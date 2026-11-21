await step('login-screen', async () => { await go('/login'); await see('Agent sign in'); await snap('login') })
await login()
for (const p of ['/dashboard','/dashboard/customers','/dashboard/savings','/dashboard/redeem','/dashboard/wallet','/dashboard/withdraw','/dashboard/commission','/dashboard/settings','/dashboard/transactions','/dashboard/calendar','/dashboard/enrol','/dashboard/support','/dashboard/report','/dashboard/customers/requests']) await step(p, async () => { await go(p); await page.waitForTimeout(6000); console.log('warm', p) })
