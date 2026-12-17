import type { InstanceConfig } from "@/config";

type SignupConfig = InstanceConfig["signup"];

export type SignUpMode = "open" | "listed" | "closed";

export function signUpMode(signup: SignupConfig): SignUpMode {
  if (!signup.signupDisabled) return "open";
  return signup.allowedEmails.length > 0 ? "listed" : "closed";
}

export function canSignUp(signup: SignupConfig, email: string): boolean {
  return !signup.signupDisabled || signup.allowedEmails.includes(email.trim().toLowerCase());
}
