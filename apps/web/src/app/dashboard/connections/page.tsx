'use client';
import {useState,useEffect} from 'react';
import {Alert,Button,Checkbox,FormControlLabel,Paper,Stack,Typography} from '@mui/material';

type Connection={_id:string;client:string;apps:string[];expires:string};
type Data={apps:{id:string;name:string;store:string}[];clients:string[];connections:Connection[]};
async function send(action:string,options:object={}){
  const response=await fetch('/api/mcp/manage',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action,...options})});
  if(!response.ok) throw Error();
  return response.json();
}
export default function Connections(){
  const [data,set]=useState<Data>(),[error,fail]=useState(false),[busy,working]=useState(false);
  const [params,request]=useState<Record<string,string>>({});
  useEffect(()=>{
    const query=new URLSearchParams(location.search);
    if(query.size!==new Set(query.keys()).size){fail(true);return}
    request(Object.fromEntries(query));
    send('list').then(set).catch(()=>fail(true));
  },[]);
  async function submit(action:string,apps:string[],id?:string){
    working(true);
    fail(false);
    try{
      const result=await send(action,{apps,id,params});
      if(action==='approve') location.assign(result.redirect);
      else set(await send('list'));
    }catch{fail(true)}finally{working(false)}
  }
  function card(connection?:Connection){
    const client=connection?.client||params.client_id;
    return <Paper key={connection?._id||'new'} variant="outlined" sx={{p:3,borderRadius:3}}>
      <Stack spacing={2} component="form" onSubmit={(event:React.FormEvent<HTMLFormElement>)=>{
        event.preventDefault();
        const apps=new FormData(event.currentTarget).getAll('app').map(String);
        if(!apps.length){fail(true);return}
        void submit(connection?'narrow':'approve',apps,connection?._id);
      }}>
        <Typography variant="h6">{connection?'Connected to':'Allow access for'} {client}</Typography>
        {connection&&<Typography>Expires {new Date(connection.expires).toLocaleDateString()}</Typography>}
        <Typography>Selected apps share reviews, statistics and matching document passages with this service. It can’t change your data. Revoking access stops future reads.</Typography>
        {data?.apps.filter(a=>!connection||connection.apps.includes(a.id)).map(a=>
          <FormControlLabel key={a.id} control={<Checkbox name="app" value={a.id} defaultChecked={!!connection}/>} label={a.name+' · '+a.store}/>)}
        <Stack direction="row" spacing={2}>
          <Button disabled={busy} variant="contained" type="submit">{connection?'Save selection':'Allow read access'}</Button>
          {connection?<Button disabled={busy} color="error" onClick={()=>submit('revoke',[],connection._id)}>Revoke</Button>:
            <Button href="/dashboard/connections">Cancel</Button>}
        </Stack>
      </Stack>
    </Paper>
  }
  return <Stack spacing={3} sx={{maxWidth:680,mx:'auto',p:3}}>
    <Typography variant="h4">Agent connections</Typography>
    {error&&<Alert severity="error">Couldn’t complete this request. Check your login and select at least one app.</Alert>}
    {!data&&!error&&<Typography>Loading connections…</Typography>}
    {data&&(params.client_id?data.clients.includes(params.client_id)?card():<Alert severity="warning">Unknown client</Alert>:
      data.connections.length?data.connections.map(card):<Typography>No agents connected. Start from your agent’s connector settings.</Typography>)}
  </Stack>
}
