import {embeddingConfig} from '../../ai/embeddings';
import {assertAIOwner} from '../../ai/config';
import {delegatedSearch,isDelegated} from '../../search/delegation';
test('a selected indexing pair cannot unlock owner features or another app',async()=>{
  const tenant='a'.repeat(24),app='b'.repeat(24);
  Object.assign(process.env,{MCP_INDEX_APPS:tenant+'/'+app,AI_REVIEW_JOBS_ENABLED:'true',AI_EMBEDDINGS_ENABLED:'true',
    AI_EMBEDDING_MAX_DB_BYTES:'1000000',MCP_SEMANTIC_ENABLED:'true'});
  expect(embeddingConfig('customer',tenant,app).pricing).toBe('embedding');
  expect(()=>embeddingConfig('customer',tenant,tenant)).toThrow();
  await delegatedSearch.run('customer',async()=>{
    expect(isDelegated('customer')).toBe(true);
    expect(isDelegated('other')).toBe(false);
    expect(()=>assertAIOwner('customer')).toThrow();
  });
  expect(isDelegated('customer')).toBe(false);
  process.env.LANGSMITH_TRACING='true';
  expect(()=>embeddingConfig('customer',tenant,app)).toThrow();
});
