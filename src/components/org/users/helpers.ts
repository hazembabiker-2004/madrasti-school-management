import { type InviteInput } from "@/lib/users";

export const EMPTY_INVITE: InviteInput = {
  fullName: "",
  email: "",
  roleId: "",
  scopeType: "organization",
  branchId: "",
};
