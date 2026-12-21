import { z } from 'zod';
import { account, active, clients, digest, grants, ids, selected } from './grants';
const OAuth = require('@node-oauth/oauth2-server');
const scope = ['feedback:read'];
export function resource() {
  const origin = new URL(process.env.MCP_ORIGIN!);
  if(origin.protocol!=='https:' || origin.origin!==process.env.MCP_ORIGIN) throw Error();
  return origin.origin+'/api/mcp';
}
export async function oauth(params:Record<string,string>, consent?:{uid:string;apps:string[]}) {
  const redirect = clients()[params.client_id];
  if(!redirect || params.client_secret || params.resource!==resource() || (params.scope && params.scope!==scope[0])) throw Error();
  const client={id:params.client_id,redirectUris:[redirect],grants:['authorization_code','refresh_token']};
  const base={client:client.id,redirect,resource:resource()};
  const db=grants();
  // Each invocation owns its redemption state. Consume and replace in one conditional write.
  let pending:Record<string,unknown>|undefined;
  async function lookup(kind:'code'|'refresh', raw:string) {
    const key=digest(raw);
    const match={...base,...active(),[kind]:key,[kind+'Until']:{$gt:new Date()}};
    const row=await db.findOne(match,{maxTimeMS:1500});
    if(!row){
      if(kind==='refresh') await db.updateOne({...base,spent:key},{$set:{revoked:true}});
      return false;
    }
    pending={...match,_id:row._id};
    const common={client,user:{id:row.uid},scope};
    return kind==='code'?{...common,authorizationCode:raw,expiresAt:row.codeUntil,redirectUri:redirect,
      codeChallenge:row.challenge,codeChallengeMethod:'S256'}:{...common,refreshToken:raw,refreshTokenExpiresAt:row.refreshUntil};
  }
  const model={
    getClient:(id:string,secret?:string)=>id===client.id&&!secret?client:false,
    validateScope:()=>scope,
    async saveAuthorizationCode(code:any) {
      if(!consent) throw Error();
      const owner=await account(consent.uid);
      const apps=selected(owner.apps.map(a=>a.id),ids.parse(consent.apps),consent.apps);
      await db.insertOne({...base,uid:consent.uid,tenant:String(owner.tenant),apps,revoked:false,
        code:digest(code.authorizationCode),codeUntil:code.expiresAt,challenge:code.codeChallenge,expires:code.expiresAt});
      return code;
    },
    getAuthorizationCode:(raw:string)=>lookup('code',raw),
    getRefreshToken:(raw:string)=>lookup('refresh',raw),
    revokeAuthorizationCode:()=>!!pending?.code,
    revokeToken:()=>!!pending?.refresh,
    async saveToken(token:any,_client:unknown,user:unknown){
      if(!pending || !token.refreshToken) throw Error();
      const now=new Date();
      const kind=pending.code?'code':'refresh';
      const update=await db.updateOne({...pending,...active(),[kind+'Until']:{$gt:now}},{
        $unset:{code:'',challenge:'',codeUntil:''},
        $set:{access:digest(token.accessToken),accessUntil:token.accessTokenExpiresAt,refresh:digest(token.refreshToken),
          refreshUntil:token.refreshTokenExpiresAt,...(pending.code?{expires:new Date(Date.now()+30*86400000)}:{})},
        ...(pending.refresh?{$push:{spent:pending.refresh} as any}:{})});
      if(!update.modifiedCount) {
        if(pending.refresh) await db.updateOne({...base,spent:pending.refresh},{$set:{revoked:true}});
        throw Error();
      }
      return {...token,client,user};
    }
  };
  const server=new OAuth({model,requirePKCE:true,authorizationCodeLifetime:90,accessTokenLifetime:900,
    refreshTokenLifetime:604800,requireClientAuthentication:{authorization_code:false,refresh_token:false}});
  const response=new OAuth.Response();
  if(consent){
    if(params.redirect_uri!==redirect || params.response_type!=='code'||params.code_challenge_method!=='S256'||
      !/^[\w-]{43}$/.test(params.code_challenge)||!params.state) throw Error();
    const request=new OAuth.Request({method:'GET',headers:{},query:{...params,scope:scope[0]}});
    await server.authorize(request,response,{authenticateHandler:{handle:()=>({id:consent.uid})}});
    const url=new URL(response.headers.location);
    url.searchParams.set('iss',process.env.MCP_ORIGIN!);
    return {redirect:url.href};
  }
  z.enum(['authorization_code','refresh_token']).parse(params.grant_type);
  if(params.grant_type==='authorization_code' && params.redirect_uri!==redirect) throw Error();
  const request=new OAuth.Request({method:'POST',query:{},headers:{'content-type':'application/x-www-form-urlencoded','content-length':String(Buffer.byteLength(new URLSearchParams(params).toString()))},body:params});
  await server.token(request,response);
  return response.body;
}
