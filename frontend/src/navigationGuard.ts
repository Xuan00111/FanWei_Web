import type { InjectionKey } from 'vue'

export type LeaveGuard = () => boolean
export type RegisterLeaveGuard = (guard: LeaveGuard) => () => void
export const leaveGuardKey: InjectionKey<RegisterLeaveGuard> = Symbol('register-leave-guard')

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
