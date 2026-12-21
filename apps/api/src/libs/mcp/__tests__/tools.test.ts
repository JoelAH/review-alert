import { Types } from 'mongoose';
import { UserModel } from '../../models/user';
import { ReviewModel } from '../../models/review';
import mongoose from 'mongoose';
import { serve } from '../../../functions/mcp/handler';
import { digest } from '../grants';

const app='a'.repeat(24), other='b'.repeat(24), tenant=new Types.ObjectId();
function rpc(method:string,params:any={}){
  return serve(new Request('https://example.invalid/api/mcp',{method:'POST',
    headers:{authorization:'Bearer synthetic','content-type':'application/json',accept:'application/json, text/event-stream'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})})).then(r=>r.json() as Promise<any>);
}
test('real MCP transport scopes discovery, aggregation, mixed app requests and revocation',async()=>{
  process.env.MCP_ORIGIN='https://example.invalid';
  process.env.MCP_CLIENTS='{"claude":"https://agent.invalid/callback"}';
  process.env.MCP_SEMANTIC_ENABLED='true';
  let revoked=false;
  const findOne=jest.fn(async (filter:any)=>revoked||filter.access!==digest('synthetic')?null:{
    uid:'actor',tenant:String(tenant),apps:[app],client:'claude',redirect:'https://agent.invalid/callback'});
  jest.spyOn(mongoose.connection,'collection').mockReturnValue({findOne,findOneAndUpdate:async()=>({count:1})} as any);
  jest.spyOn(UserModel,'findOne').mockReturnValue({select:()=>({maxTimeMS:()=>({lean:async()=>({
    _id:tenant,apps:[{_id:app,appId:'selected'},{_id:other,appId:'secret'}]})})})} as any);
  const aggregate=jest.spyOn(ReviewModel,'aggregate').mockReturnValue({option:async()=>[{_id:1,count:3}]} as any);
  const modern=await serve(new Request('https://example.invalid/api/mcp',{method:'POST',
    headers:{authorization:'Bearer synthetic','content-type':'application/json',accept:'application/json, text/event-stream',
      'mcp-method':'server/discover','mcp-protocol-version':'2026-07-28'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method:'server/discover',params:{_meta:{
      'io.modelcontextprotocol/protocolVersion':'2026-07-28','io.modelcontextprotocol/clientInfo':{name:'test',version:'1'},
      'io.modelcontextprotocol/clientCapabilities':{}}}})}));
  expect(modern.status).toBe(200);
  expect(await modern.text()).toContain('AppReviewQuest');
  const tools=await rpc('tools/list');
  expect(tools.result.tools.map((t:any)=>t.name).sort()).toEqual(['getReview','getReviewStatistics','getReviewTrends','listApps','listReviews','searchDocuments','searchReviews']);
  const call=(name:string,args:any)=>rpc('tools/call',{name,arguments:args});
  const apps=await call('listApps',{});
  expect(JSON.stringify(apps)).toContain('selected');
  expect(JSON.stringify(apps)).not.toContain('secret');
  const denied=await call('getReviewStatistics',{appIds:[app,other]});
  expect(denied.result.isError).toBe(true);
  expect(aggregate).not.toHaveBeenCalled();
  const counts=await call('getReviewStatistics',{appIds:[app]});
  expect(JSON.parse(counts.result.content[0].text).total).toBe(3);
  expect(aggregate.mock.calls[0][0]![0]).toMatchObject({$match:{user:tenant,appId:{$in:[new Types.ObjectId(app)]}}});
  const reviews=jest.spyOn(ReviewModel,'find').mockReturnValue({select:()=>({sort:()=>({limit:()=>({maxTimeMS:()=>({
    lean:async()=>[{comment:'contact private@example.invalid',_id:app,rating:2}]})})})})} as any);
  for(const name of ['listReviews','getReview']){
    const result=await call(name,{appIds:[app],...(name==='getReview'?{reviewId:app}:{})});
    expect(result.result.content[0].text).not.toContain('private@example.invalid');
  }
  expect(reviews).toHaveBeenCalledTimes(2);
  const trend=await call('getReviewTrends',{appIds:[app]});
  expect(JSON.parse(trend.result.content[0].text).total).toBe(3);
  for(const name of ['searchReviews','searchDocuments']){
    expect((await call(name,{query:'login',appIds:[other]})).result.isError).toBe(true);
  }
  revoked=true;
  expect((await call('listApps',{})).error).toBe('invalid_token');
});
