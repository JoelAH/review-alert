export function GET(){
  const origin=process.env.MCP_ORIGIN;
  if(process.env.MCP_ENABLED!=='true'||!origin) return new Response(null,{status:404});
  return Response.json({issuer:origin,authorization_endpoint:origin+'/api/mcp/authorize',token_endpoint:origin+'/api/mcp/token',
    revocation_endpoint:origin+'/api/mcp/revoke',response_types_supported:['code'],grant_types_supported:['authorization_code','refresh_token'],
    token_endpoint_auth_methods_supported:['none'],code_challenge_methods_supported:['S256'],scopes_supported:['feedback:read']});
}
