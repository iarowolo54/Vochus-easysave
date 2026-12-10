import { formatNaira } from '@/lib/format'
import { codeEmailMessage } from '@/lib/email-template'
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { excludeExpiredPending, IN_FLIGHT_REDEMPTION_STATUSES, inCurrentTerm } from '@/lib/redemption-statuses'
import { describeOpenRequest } from '@/lib/redemption-open-request'
import { sendSMS } from '@/lib/kudisms'
import { collectionCodeChannels } from '@/lib/customer-channels'
import { sendMail } from '@/lib/mail'
import { createRedemptionWithUniqueCode } from '@/lib/redemption-create'
import { redemptionDeduction, planHasCashDeposit } from '@/lib/wallet-rates'
import { collectionFee } from '@/lib/commission-ledger'
import { isEarlyCollection, isFlexible, shortDate } from '@/lib/flexible-savings'
import { money } from '@/lib/wallet-guard'
import { logAudit } from '@/lib/audit'
import { bankByCode } from '@/lib/banks'
import { notifications } from '@/lib/notifications'
import { accountNameMatches, AGENT_REQUEST_PREFIX, cleanAccountName, otherNameWarning, payoutDestination } from '@/lib/payout-account'

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const agent = await prisma.agent.findFirst({ where: { agentId: session.user.agentId } })
    if (!agent) return NextResponse.json({ error: 'Agent not found' }, { status: 404 })

    const body = await req.json()
    const { planId, customerId, payoutMethod, accountNumber, bankCode } = body
    const typedAccountName = cleanAccountName(body.accountName)
    const listedBank = bankByCode(bankCode)
    if (typeof planId !== 'string' || !planId || typeof customerId !== 'string' || !customerId) {
      return NextResponse.json({ error: 'Missing fields: planId and customerId required' }, { status: 400 })
    }

    const isBank = payoutMethod === 'Bank Transfer' || payoutMethod === 'BankTransfer'
    if (isBank && (!accountNumber || !bankCode)) {
      return NextResponse.json({ error: 'Bank account details required for Bank Transfer payout' }, { status: 400 })
    }
    if (isBank && (!/^\d{10}$/.test(String(accountNumber)) || !listedBank)) {
      return NextResponse.json({ error: 'Account numbers have 10 digits. Check the account number and bank.' }, { status: 400 })
    }
    if (isBank && !typedAccountName) {
      return NextResponse.json({ error: 'Enter the account name exactly as it is on the bank account.' }, { status: 400 })
    }

    const plan = await prisma.savingsPlan.findFirst({
      where: { id: planId, customerId, customer: { agentId: agent.id } },
      include: { customer: { select: { id: true, firstName: true, lastName: true, agentId: true, phone: true, email: true, emailVerifiedAt: true } } },
    })

    if (!plan) return NextResponse.json({ error: 'Plan not found' }, { status: 404 })
    // Online customers collect through their own app, where the request and its code are theirs.
    if (plan.source === 'self') return NextResponse.json({ error: 'This is an online plan. Ask the customer to redeem from it in their Vochus app.' }, { status: 400 })
    if (!['Active', 'Matured'].includes(plan.status)) return NextResponse.json({ error: `Plan status is "${plan.status}" — must be Active or Matured` }, { status: 400 })
    if (plan.balance <= 0) return NextResponse.json({ error: 'No balance to redeem' }, { status: 400 })

    // Nothing checks the account with the bank, so the name is what the agent typed. A name that isn't the customer's is
    // held for a super admin, who sees both names and checks the account in their own bank app before paying. See heldForNameCheck.
    const resolvedAccountName: string | null = isBank ? typedAccountName : null
    const resolvedBankName: string | null = isBank ? listedBank!.name : null
    const nameCheckHeld = isBank && !accountNameMatches(typedAccountName!, plan.customer)

    const existing = await prisma.earlyRedemption.findFirst({
      where: { savingsPlanId: planId, status: { in: IN_FLIGHT_REDEMPTION_STATUSES }, ...excludeExpiredPending(), ...inCurrentTerm(plan.cycleStartedAt) },
    })
    if (existing) return NextResponse.json({ error: 'A pending redemption request already exists for this customer', openRequest: describeOpenRequest(existing) }, { status: 409 })

    // Before the plan's end date this is an early collection, recorded and worded as one (flexible plans count the
    // whole end date as matured, the same rule their penalty uses).
    const now = new Date()
    const isEarly = isFlexible(plan.cadence) ? isEarlyCollection(plan.maturityDate, now) : now < plan.maturityDate
    const tokenExpiry = new Date(Date.now() + 24 * 60 * 60 * 1000)
    const ref = `${AGENT_REQUEST_PREFIX}${Date.now().toString(36).toUpperCase()}`
    const customerName = `${plan.customer.firstName} ${plan.customer.lastName}`

    const hasCashDeposit = await planHasCashDeposit(prisma, plan.id)
    const fee = await collectionFee(prisma, { id: plan.id, cadence: plan.cadence, dailyAmount: plan.dailyAmount, source: plan.source, maturityDate: plan.maturityDate, periodDays: plan.periodDays }, plan.balance, new Date())
    const rates = redemptionDeduction({ balance: plan.balance, dailyAmount: plan.dailyAmount, cadence: plan.cadence, hasCashDeposit, periodDays: plan.periodDays, initiator: 'admin', source: (plan as any).source })
    const deduction = money(fee.feeRule === 'v2' ? fee.penalty : rates.total)
    const netPayout = money(plan.balance - deduction)

    // Collision-safe create: retries if the random code's hash is already taken
    // (token is @unique) instead of 500ing.
    // notify: collectionRequested
    const { code: token } = await createRedemptionWithUniqueCode(prisma, (tokenHash) => ({
      ref,
      savingsPlanId: planId,
      type: isEarly ? 'early' : 'matured',
      reason: isEarly ? 'Early redemption - asked for by the agent' : 'Plan matured - customer redemption',
      status: 'Pending',
      balance: plan.balance,
      penalty: deduction,
      netPayout,
      feeRule: fee.feeRule,
      feeAgent: fee.feeRule === 'v2' ? fee.feeAgent : 0,
      token: tokenHash,
      tokenExpiry,
      payoutMethod: payoutMethod ?? 'Cash',
      accountNumber: isBank ? String(accountNumber) : null,
      accountName: resolvedAccountName,
      bankCode: isBank ? String(bankCode) : null,
      bankName: resolvedBankName,
    }), undefined, undefined, r => notifications.collectionRequested({
      id: r.id, customerId: plan.customer.id, agentId: agent.id, customerName,
      amount: netPayout, byCustomer: false,
    }))

    const expiryStr = tokenExpiry.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos' })
    const destination = isBank && resolvedBankName
      ? `${payoutDestination(resolvedBankName, String(accountNumber))}${nameCheckHeld && resolvedAccountName ? ` ${otherNameWarning(resolvedAccountName)}` : ''}`
      : ''
    // Kept to one SMS page (160 characters) in the usual case: every extra page is charged.
    const smsExpiry = tokenExpiry.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos' })
    const smsDestination = isBank && resolvedBankName
      ? ` Pays to ${resolvedBankName} ****${String(accountNumber).slice(-4)}${nameCheckHeld && resolvedAccountName ? ` in the name ${resolvedAccountName}, not you. Only share if you agreed.` : '.'}`
      : ' Give it only to your agent.'
    const smsBody = `Vochus: Redeem code ${token} for N${netPayout.toLocaleString()}. Expires ${smsExpiry}.${smsDestination}`

    // The plaintext token is delivered only out-of-band (SMS/email) — never
    // logged. Only its hash is stored (createRedemptionWithUniqueCode above).
    // Only cash plans reach this route (online plans are refused above), so the SMS always goes.
    const channels = collectionCodeChannels({ online: false, email: plan.customer.email, emailVerifiedAt: plan.customer.emailVerifiedAt })
    // sms: collection code — cash customer, always
    sendSMS(plan.customer.phone, smsBody).catch(() => {})

    // A code goes only to an email the customer confirmed: an unconfirmed one may be a typo that reaches a stranger.
    if (channels.includes('email') && plan.customer.email) {
      sendMail({
        to: plan.customer.email,
        ...codeEmailMessage({
          subject: 'Your Vochus Easy Save Redemption Token',
          preheader: 'Give this token to your agent to redeem your payout.',
          heading: `Hi ${plan.customer.firstName}, here is your redemption token`,
          intro: `${isEarly ? `You asked to redeem from your savings plan before its end date (${shortDate(plan.maturityDate)}).` : 'Your savings plan has ended.'} Give the token below to your agent to redeem your payout.`,
          code: token,
          caption: `Expires ${expiryStr}. Do not share this token with anyone other than your registered Vochus agent.`,
          rows: [['Balance', formatNaira(plan.balance)], ['Deduction', formatNaira(deduction)], ['Payout amount', formatNaira(netPayout), 'strong'], ['Reference', ref]],
          note: destination || undefined,
        }),
      }).catch(() => {})
    }

    logAudit({
      action: 'redemption_requested',
      entity: 'EarlyRedemption',
      details: `Agent ${agent.name} (${agent.agentId}) created ${isEarly ? 'an early' : 'a matured'} redemption request for ${customerName} — plan ${planId}, balance ₦${plan.balance.toLocaleString()}, net payout ₦${netPayout.toLocaleString()}, ref ${ref}${nameCheckHeld ? `, HELD: account in the name ${resolvedAccountName}` : ''}`,
      actorType: 'agent',
      actorId: agent.id,
      actorName: agent.name,
    })

    // Super admins are notified at the admin-approval stage (when the agent approves and
    // sends to admin — see api/agent/redemption/[id]), not at request creation.
    const nameCheckNote = nameCheckHeld
      ? `This account is in the name ${resolvedAccountName}, not ${customerName}. A super admin will have to check it before it can be paid. The customer can also redeem in their Vochus app if they have it.`
      : undefined
    return NextResponse.json({ ref, nameCheckNote, tokenExpiry, balance: plan.balance, deduction, netPayout, customerName, sentTo: { phone: plan.customer.phone, email: channels.includes('email') ? plan.customer.email : null } })
  } catch (err: any) {
    console.error('[redemption/request]', err)
    return NextResponse.json({ error: err?.message ?? 'Internal server error' }, { status: 500 })
  }
}
