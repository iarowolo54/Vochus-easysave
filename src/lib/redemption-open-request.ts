// Client-safe (no server imports): what an agent is told about a request that already holds a plan,
// and whether they may cancel it themselves.

/** Agent-made requests carry this prefix; customer-made ones start RED-. */
const AGENT_REF_PREFIX = 'RDM-'

type OpenRow = { id: string; ref: string; status: string; netPayout: number; payoutMethod: string; tokenExpiry: Date | string | null }

/** Where the request is stuck: waiting for the customer's code, for this agent's approval, or with the office. */
export type OpenRequestStage = 'code' | 'agent' | 'office'

export interface OpenRequestInfo {
  id: string
  ref: string
  stage: OpenRequestStage
  netPayout: number
  payoutMethod: string
  /** ISO time the customer's code stops working (code stage only). */
  codeExpires: string | null
  canCancel: boolean
}

/** The agent may drop a request only before the customer's code was confirmed: nothing has been decided about the money yet.
 *  Only their own kind (agent-made, with a code); a customer's own request or one the office made is not theirs to drop. */
export const canAgentCancel = (r: Pick<OpenRow, 'ref' | 'status' | 'tokenExpiry'>) =>
  r.status === 'Pending' && r.tokenExpiry != null && r.ref.startsWith(AGENT_REF_PREFIX)

export function describeOpenRequest(r: OpenRow): OpenRequestInfo {
  const stage: OpenRequestStage = r.status === 'Pending' ? 'code' : r.status === 'TokenValidated' ? 'agent' : 'office'
  return {
    id: r.id,
    ref: r.ref,
    stage,
    netPayout: r.netPayout,
    payoutMethod: r.payoutMethod,
    codeExpires: stage === 'code' && r.tokenExpiry ? new Date(r.tokenExpiry).toISOString() : null,
    canCancel: canAgentCancel(r),
  }
}
