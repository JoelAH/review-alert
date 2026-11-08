---
inclusion: always
---

# MCP Server and Context7 Integration Guidelines

## Context7 Usage Requirements

- **Always use Context7** when working with Agents or Specs in this project
- Context7 provides up-to-date documentation and library information that enhances code generation and problem-solving
- Before implementing any external library integration, use Context7 to fetch current documentation and best practices

## MCP Server Integration Patterns

When working with Model Context Protocol (MCP) servers:

1. **Library Resolution**: Always resolve library IDs using `resolve-library-id` before fetching documentation
2. **Documentation Fetching**: Use `get-library-docs` with appropriate token limits (default 5000) and specific topics when needed
3. **Integration Priority**: Prioritize Context7-sourced information over outdated documentation or assumptions

## Implementation Guidelines

- Leverage Context7 for accurate API references when integrating new libraries
- Use Context7 to validate implementation patterns against current best practices
- When troubleshooting library-specific issues, consult Context7 for the most recent solutions and workarounds

## Code Quality Standards

- Ensure all MCP server integrations follow the project's TypeScript and Next.js conventions
- Maintain consistency with existing authentication patterns when adding new MCP-enabled features
- Document any Context7-derived implementation decisions in code comments for future reference