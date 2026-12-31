import { execSync } from 'node:child_process';
import { siteConfig } from '../src/config/siteConfig.ts';

// With no data-pagefind-body markers the CLI would index every page.
if (siteConfig.features.search) {
  execSync('pagefind --site dist', { stdio: 'inherit' });
}
