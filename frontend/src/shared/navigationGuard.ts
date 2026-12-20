export type LeaveGuard = () => boolean

export function createLeaveGuards() {
  const guards = new Set<LeaveGuard>()
  return {
    register(guard: LeaveGuard) {
      guards.add(guard)
      return () => { guards.delete(guard) }
    },
    allow() { return [...guards].every(guard => guard()) },
  }
}
