import {createHash} from 'node:crypto';
jest.mock('../grants',()=>({...jest.requireActual('../grants'),account:jest.fn(),grants:jest.fn()}));
const grants=require('../grants');
const {oauth}=require('../oauth');
const app='a'.repeat(24),other='b'.repeat(24);
test('selection rejects mixed scopes, removed apps and empty scopes',()=>{
  expect(grants.selected([app,other],[app],[app])).toEqual([app]);
  for(const request of [[],[other],[app,other]]) expect(()=>grants.selected([app,other],[app],request)).toThrow();
  expect(()=>grants.selected([],[app],[app])).toThrow();
});
test.each(['claude','chatgpt'])('%s code exchange, replay and token rotation',async client_id=>{
  const redirect_uri='https://agent.invalid/callback';
  process.env.MCP_CLIENTS=JSON.stringify({[client_id]:redirect_uri});
  process.env.MCP_ORIGIN='https://example.invalid';
  let record:any;
  const db={
    insertOne:async(row:any)=>{record=row},
    findOne:async(filter:any)=>filter.code&&record.code===filter.code||filter.refresh&&record.refresh===filter.refresh?record:null,
    updateOne:async(filter:any,update:any)=>{
      if(filter.spent && filter.spent!==record.spent)return {modifiedCount:0};
      if(filter.code&&record.code!==filter.code||filter.refresh&&record.refresh!==filter.refresh)return {modifiedCount:0};
      Object.assign(record,update.$set,update.$push);
      delete record.code;
      return {modifiedCount:1};
    }
  };
  jest.spyOn(grants,'grants').mockReturnValue(db as any);
  jest.spyOn(grants,'account').mockResolvedValue({tenant:'test',apps:[{id:app}]} as any);
  const code_verifier='a'.repeat(48);
  const base={client_id,resource:grantsResource()};
  const params={...base,redirect_uri,response_type:'code',state:'test',code_challenge_method:'S256',
    code_challenge:createHash('sha256').update(code_verifier).digest('base64url')};
  const consent={uid:'owner',apps:[app]};
  await expect(oauth({...params,redirect_uri:'https://other.invalid'},consent)).rejects.toThrow();
  const result=await oauth(params,consent);
  const code=new URL(result.redirect).searchParams.get('code')!;
  const exchange={...base,redirect_uri,code,code_verifier,grant_type:'authorization_code'};
  await expect(oauth({...exchange,code_verifier:'b'.repeat(48)})).rejects.toThrow();
  await expect(oauth({...exchange,resource:'https://other.invalid'})).rejects.toThrow();
  const races=await Promise.allSettled([oauth(exchange),oauth(exchange)]);
  expect(races.filter(r=>r.status==='fulfilled')).toHaveLength(1);
  const tokens=(races.find(r=>r.status==='fulfilled') as PromiseFulfilledResult<any>).value;
  expect(record.access).toBe(grants.digest(tokens.access_token));
  await expect(oauth(exchange)).rejects.toThrow();
  const refresh={...base,grant_type:'refresh_token',refresh_token:tokens.refresh_token};
  const next=await oauth(refresh);
  expect(next.access_token).not.toEqual(tokens.access_token);
  await expect(oauth(refresh)).rejects.toThrow();
  expect(record.revoked).toBe(true);
});
function grantsResource(){return process.env.MCP_ORIGIN+'/api/mcp'}
