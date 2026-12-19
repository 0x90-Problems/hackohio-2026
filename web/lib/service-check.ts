// Whether a service (Folders, Chat, Whiteboard) is switched on. A yes is kept for the rest of the
// page's life; a no is asked again next time, because it can come from a request that failed or a
// sign-in that hadn't finished, and a kept no would show the service as "Soon" until a reload.
export function keepYes(ask: () => Promise<boolean>) {
  let yes = false
  let pending: Promise<boolean> | null = null
  return () => {
    if (yes) return Promise.resolve(true)
    pending ??= ask()
      .catch(() => false)
      .then((on) => {
        yes = on
        pending = null
        return on
      })
    return pending
  }
}
