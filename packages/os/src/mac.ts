import type { Permission } from "@speechify/protocol";
import { release } from "node:os";

export const frameworks = "/System/Library/Frameworks";

const privacy = "System Settings > Privacy & Security";

const renamedAccessibility = [27, 3] as const;

const accessibilityName = () => {
  const [major = 0, minor = 0] = release().split(".").map(Number);
  const [since, sinceMinor] = renamedAccessibility;
  return major > since || (major === since && minor >= sinceMinor)
    ? "System & App Protection Override"
    : "Accessibility";
};

export const privacyPage = (permission: Permission) =>
  `${privacy} > ${permission === "Accessibility" ? accessibilityName() : permission}`;
