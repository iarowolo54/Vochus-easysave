// Pure, so the admin page can use it too.
/** Whether the bank account name shares a name with the customer — the office is warned when it doesn't. */
export function accountNameMatches(c: { firstName: string; lastName: string }, accountName: string): boolean {
  const words = new Set(accountName.toLowerCase().split(/[^a-z]+/).filter(Boolean))
  return [c.firstName, c.lastName].some(n => n.toLowerCase().split(/[^a-z]+/).some(w => w && words.has(w)))
}
