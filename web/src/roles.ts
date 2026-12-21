// Who can do what on screen. These lists copy the rules in the API
// (api/src/issues.ts and api/src/counts.ts). The API still checks every request;
// this file only hides buttons a person is not allowed to use.

export type Role =
  | 'ADMIN' | 'WAREHOUSE_MANAGER' | 'PHARMACIST' | 'STORE_MANAGER' | 'STORE_STAFF' | 'VIEWER';

const CAN_ISSUE: Role[] = ['ADMIN', 'WAREHOUSE_MANAGER', 'PHARMACIST', 'STORE_MANAGER', 'STORE_STAFF'];
const CAN_APPROVE: Role[] = ['ADMIN', 'WAREHOUSE_MANAGER', 'STORE_MANAGER'];
const CAN_RECALL: Role[] = ['ADMIN', 'WAREHOUSE_MANAGER', 'PHARMACIST'];
const CAN_APPROVE_LARGE: Role[] = ['ADMIN', 'WAREHOUSE_MANAGER'];

// Read the role from the login token (the middle part of a JWT is base64url JSON).
export function roleFromToken(token: string): Role | null {
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(atob(part)) as { role?: Role };
    return payload.role ?? null;
  } catch {
    return null;
  }
}

export const canIssue = (role: Role | null) => role !== null && CAN_ISSUE.includes(role);
export const canIssueScheduleH = (role: Role | null) => role === 'PHARMACIST';
export const canReject = (role: Role | null) => role !== null && CAN_APPROVE.includes(role);

// A large difference needs the warehouse manager or an admin (BRD rule 6)
export function canApprove(role: Role | null, needsSeniorApproval: boolean) {
  if (role === null) return false;
  return needsSeniorApproval ? CAN_APPROVE_LARGE.includes(role) : CAN_APPROVE.includes(role);
}
export const canRecall = (role: Role | null) => role !== null && CAN_RECALL.includes(role);
