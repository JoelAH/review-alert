export function GET(){
  const origin=process.env.MCP_ORIGIN;
  if(process.env.MCP_ENABLED!=='true'||!origin) return new Response(null,{status:404});
  return Response.json({resource:origin+'/api/mcp',authorization_servers:[origin],scopes_supported:['feedback:read']});
}
