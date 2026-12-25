import { type GuardianLinkInput, type StudentInput } from "@/lib/school";

export const EMPTY: StudentInput = {
  fullName: "",
  fullNameEn: "",
  branchId: "",
  gender: "",
  dateOfBirth: "",
  nationalId: "",
  phone: "",
  previousSchool: "",
  guardianName: "",
  guardianPhone: "",
  guardianEmail: "",
  relationship: "father",
  schemeId: "",
};

export const EMPTY_LINK: GuardianLinkInput = {
  guardianId: "",
  relationship: "father",
  isPrimary: false,
  canPickup: true,
  livesWith: false,
};
