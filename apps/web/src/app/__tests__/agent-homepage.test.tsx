import { render, screen } from '@testing-library/react';
import Home, { metadata } from '../page';

it('explains agent access and links to the connection instructions', () => {
  const { container } = render(<Home />);
  expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/AI agent.*app reviews/);
  expect(screen.getByText(/Read-only access/)).toBeTruthy();
  for (const link of container.querySelectorAll('a[href^="#"]')) {
    expect(document.getElementById(link.getAttribute('href')!.slice(1))).toBeTruthy();
  }
  const schema = JSON.parse(container.querySelector('script[type="application/ld+json"]')!.textContent!);
  const product = schema['@graph'].find((entry: any) => entry['@type'] === 'SoftwareApplication');
  expect(product.url).toBe('https://www.appreviewquest.com');
  expect(product.featureList.join(' ')).toContain('MCP');
  expect(product.description).toEqual(metadata.description);
});
