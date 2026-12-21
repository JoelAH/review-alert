import { assistantContractCases, evaluateAssistantContracts } from '../assistant-contract-eval';
it('passes the twenty repeatable synthetic output/security contract cases without provider calls', () => {
  expect(assistantContractCases).toHaveLength(20); expect(evaluateAssistantContracts()).toMatchObject({ cases: 20, passed: 20, providerCalls: 0 });
  expect(global.fetch).not.toHaveBeenCalled();
});
