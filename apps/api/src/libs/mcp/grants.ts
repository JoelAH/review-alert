import { createHash } from 'node:crypto';
import { z } from 'zod';
import mongoose from 'mongoose';
import { UserModel } from '../models/user';

export const ids = z.array(z.string().regex(/^[a-f0-9]{24}$/)).min(1).max(50).refine(a => new Set(a).size === a.length);
export const digest = (value:string) => createHash('sha256').update(value).digest('hex');
export const grants = () => mongoose.connection.collection('mcp_connections');
export const active = () => ({ revoked:false, expires:{$gt:new Date()} });
export async function account(uid:string) {
  const owner = await UserModel.findOne({uid}).select('_id apps').maxTimeMS(2000).lean();
  if (!owner) throw Error();
  return { tenant:owner._id, apps:owner.apps.map(a=>({id:String(a._id), name:a.appId, store:a.store})) };
}
export function selected(owned:string[], allowed:string[], requested:string[]) {
  if (!ids.safeParse(requested).success || requested.some(id=>!allowed.includes(id)||!owned.includes(id))) throw Error();
  return requested;
}
export async function authorize(token:string, requested?:string[]) {
  const grant = await grants().findOne({...active(),resource:process.env.MCP_ORIGIN+'/api/mcp',access:digest(token),accessUntil:{$gt:new Date()}},{maxTimeMS:1500});
  if (!grant || clients()[grant.client] !== grant.redirect) throw Error();
  const owner = await account(grant.uid);
  if (String(owner.tenant)!==grant.tenant) throw Error();
  const apps = owner.apps.filter(a=>grant.apps.includes(a.id));
  selected(apps.map(a=>a.id),grant.apps,requested ?? apps.map(a=>a.id));
  return {...owner,apps,uid:String(grant.uid),connection:String(grant._id)};
}
export function clients():Record<string,string> {
  const config = z.partialRecord(z.enum(['claude','chatgpt']),z.string().url().startsWith('https://')).parse(JSON.parse(process.env.MCP_CLIENTS || '{}'));
  return Object.assign(Object.create(null),config);
}
export async function limit(key:string, max:number) {
  const minute = Math.floor(Date.now()/60000);
  const row = await mongoose.connection.collection('mcp_limits').findOneAndUpdate(
    { key:digest(key),minute },{$inc:{count:1},$setOnInsert:{expires:new Date(Date.now()+120000)}},
    {upsert:true,returnDocument:'after',maxTimeMS:1000});
  if (!row || row.count>max) throw Error();
}
export async function manage(uid:string,input:any) {
  const owner = await account(uid);
  const scope = {uid,tenant:String(owner.tenant),...active()};
  if(input.action==='list') return {apps:owner.apps,clients:Object.keys(clients()),connections:await grants().find(scope,
    {projection:{client:1,apps:1,expires:1},maxTimeMS:1500}).limit(100).toArray()};
  const _id = new mongoose.Types.ObjectId(z.string().regex(/^[a-f0-9]{24}$/).parse(input.id));
  if(input.action==='revoke') await grants().updateOne({...scope,_id},{$set:{revoked:true}});
  else if(input.action==='narrow') {
    const apps=ids.parse(input.apps);
    selected(owner.apps.map(a=>a.id),apps,apps);
    const result=await grants().updateOne({...scope,_id,apps:{$all:apps}},{$set:{apps}});
    if(!result.matchedCount) throw Error();
  } else throw Error();
  return {ok:true};
}
