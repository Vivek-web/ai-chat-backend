const roleHierarchy = Object.freeze({
  customer: Object.freeze(["customer"]),
  support_agent: Object.freeze(["customer", "support_agent"]),
  admin: Object.freeze(["customer", "support_agent", "admin"])
});

export function parseRoleArgument(args) {
  const roleArgumentIndex = args.findIndex((argument) => argument.startsWith("--role="));
  const userRole = roleArgumentIndex === -1
    ? "customer"
    : args[roleArgumentIndex].slice("--role=".length);

  return {
    userRole,
    remainingArgs: roleArgumentIndex === -1
      ? args
      : args.filter((_, index) => index !== roleArgumentIndex)
  };
}

export function getAllowedDocumentRoles(userRole) {
  if (typeof userRole !== "string" || !Object.hasOwn(roleHierarchy, userRole)) {
    throw new Error("Unsupported role. Use customer, support_agent, or admin.");
  }
  return roleHierarchy[userRole];
}
