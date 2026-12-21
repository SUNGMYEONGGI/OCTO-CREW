// "앱 연결": a catalog of MCP servers and skills, plus custom MCP and plugins.
import type { Broadcast, McpServer, McpStatus, Skill } from '../shared/types';
import { t, type MessageKey } from './i18n';
import { h, fill, $, act, icon, dialog, skillDetail, openModal, closeModal, toast, popover, type Child } from './ui';
import { LOGOS } from './logos';
import { importTemplate } from './share';

type AppCat = 'all' | 'rec' | 'productivity' | 'communication' | 'design' | 'code' | 'data' | 'sales' | 'commerce' | 'web' | 'skills' | 'custom';

interface CatalogItem {
  name: string;
  title: string;
  desc: string;
  descKey?: MessageKey;
  cat: AppCat;
  color?: string;
  logo?: string;
  rec?: boolean;
  secret?: string;
  help?: string; // where to get the secret
  cfg: Partial<McpServer>;
}
type Tile = { name?: string; title?: string; color?: string; logo?: string };
type Page = () => [Child, Child];

// cfg.url: remote server; it signs in through the browser (OAuth) only if it asks to.
// secret: a token the user pastes. cfg.command: runs locally with no account.
const CATALOG: CatalogItem[] = [
  { name: 'gmail', title: 'Gmail', desc: 'Search, read and draft emails in your Gmail inbox.', cat: 'communication', rec: true, cfg: { url: 'https://gmailmcp.googleapis.com/mcp/v1' } },
  { name: 'google-calendar', title: 'Google Calendar', desc: 'See your schedule, events and free time.', cat: 'productivity', rec: true, cfg: { url: 'https://calendarmcp.googleapis.com/mcp/v1' } },
  { name: 'google-drive', title: 'Google Drive', desc: 'Find and read files in your Drive.', cat: 'productivity', cfg: { url: 'https://drivemcp.googleapis.com/mcp/v1' } },
  { name: 'google-docs', title: 'Google Docs', desc: 'Read and write Google Docs.', cat: 'productivity', cfg: { url: 'https://docsmcp.googleapis.com/mcp/v1' } },
  { name: 'google-sheets', title: 'Google Sheets', desc: 'Read and update spreadsheets.', cat: 'productivity', cfg: { url: 'https://sheetsmcp.googleapis.com/mcp/v1' } },
  { name: 'google-slides', title: 'Google Slides', desc: 'Read and build presentations.', cat: 'productivity', cfg: { url: 'https://slidesmcp.googleapis.com/mcp/v1' } },
  { name: 'google-chat', title: 'Google Chat', desc: 'Read spaces and send messages in Google Chat.', cat: 'communication', cfg: { url: 'https://chatmcp.googleapis.com/mcp/v1' } },
  { name: 'granola', title: 'Granola', desc: 'Your meetings in your workflow. Notes and transcripts.', cat: 'productivity', color: '#5b8c3a', rec: true, cfg: { url: 'https://mcp.granola.ai/mcp' } },
  { name: 'postman', title: 'Postman', desc: 'Work with Postman from your agent: collections, APIs, environments.', cat: 'code', rec: true, cfg: { url: 'https://mcp.postman.com/mcp' } },
  { name: 'agentmail', title: 'AgentMail', desc: 'Email inboxes for agents. Create, send and receive.', cat: 'communication', color: '#111', rec: true, cfg: { url: 'https://mcp.agentmail.to/mcp' } },
  { name: 'apify', title: 'Apify', desc: 'Official Apify actors for scraping and automation.', cat: 'web', color: '#246dff', rec: true, cfg: { url: 'https://mcp.apify.com' } },
  { name: 'grafana', title: 'Grafana Labs', desc: 'Dashboards, alerts and observability data.', cat: 'data', rec: true, cfg: { url: 'https://mcp.grafana.com/mcp' } },
  { name: 'posthog', title: 'PostHog', desc: 'Access PostHog analytics, feature flags and experiments.', cat: 'data', rec: true, cfg: { url: 'https://mcp.posthog.com/mcp' } },
  { name: 'notion', title: 'Notion', desc: 'Search Notion pages and databases, create and edit content.', cat: 'productivity', cfg: { url: 'https://mcp.notion.com/mcp' } },
  { name: 'atlassian', title: 'Atlassian', desc: 'Jira issues and Confluence pages.', cat: 'productivity', cfg: { url: 'https://mcp.atlassian.com/v1/mcp' } },
  { name: 'linear', title: 'Linear', desc: 'Issues, projects and cycles in Linear.', cat: 'productivity', cfg: { url: 'https://mcp.linear.app/mcp' } },
  { name: 'airtable', title: 'Airtable', desc: 'Read and update bases, tables and records.', cat: 'productivity', cfg: { url: 'https://mcp.airtable.com/mcp' } },
  { name: 'dropbox', title: 'Dropbox', desc: 'Find, read and organize Dropbox files.', cat: 'productivity', cfg: { url: 'https://mcp.dropbox.com/mcp' } },
  { name: 'clickup', title: 'ClickUp', desc: 'Tasks, docs and goals in ClickUp.', cat: 'productivity', cfg: { url: 'https://mcp.clickup.com/mcp' } },
  { name: 'monday', title: 'monday.com', desc: 'Boards, items and updates on monday.com.', cat: 'productivity', color: '#ff3d57', cfg: { url: 'https://mcp.monday.com/mcp' } },
  { name: 'calendly', title: 'Calendly', desc: 'Scheduling links, events and invitees.', cat: 'productivity', cfg: { url: 'https://mcp.calendly.com' } },
  { name: 'zapier', title: 'Zapier', desc: 'Run actions across thousands of apps with Zapier.', cat: 'productivity', cfg: { url: 'https://mcp.zapier.com/api/mcp/mcp' } },
  { name: 'slack', title: 'Slack', desc: 'Read channels and threads, search and post messages.', cat: 'communication', color: '#4a154b', cfg: { url: 'https://mcp.slack.com/mcp' } },
  { name: 'asana', title: 'Asana', desc: 'Tasks, projects and goals in Asana.', cat: 'productivity', color: '#f06a6a', cfg: { url: 'https://mcp.asana.com/v2/mcp' } },
  { name: 'box', title: 'Box', desc: 'Search, read and organize Box files.', cat: 'productivity', color: '#0061d5', cfg: { url: 'https://mcp.box.com' } },
  { name: 'hubspot', title: 'HubSpot', desc: 'Contacts, companies and deals in HubSpot.', cat: 'sales', color: '#ff7a59', cfg: { url: 'https://mcp.hubspot.com' } },
  { name: 'intercom', title: 'Intercom', desc: 'Conversations, contacts and help center.', cat: 'communication', cfg: { url: 'https://mcp.intercom.com/mcp' } },
  { name: 'figma', title: 'Figma', desc: 'Turn designs into code with layout and style data.', cat: 'design', cfg: { url: 'https://mcp.figma.com/mcp' } },
  { name: 'canva', title: 'Canva', desc: 'Create and edit Canva designs.', cat: 'design', color: '#00c4cc', cfg: { url: 'https://mcp.canva.com/mcp' } },
  { name: 'miro', title: 'Miro', desc: 'Read and draw on Miro boards.', cat: 'design', cfg: { url: 'https://mcp.miro.com/' } },
  { name: 'webflow', title: 'Webflow', desc: 'Sites, pages and CMS collections.', cat: 'design', cfg: { url: 'https://mcp.webflow.com/mcp' } },
  { name: 'wix', title: 'Wix', desc: 'Build and manage Wix sites.', cat: 'design', cfg: { url: 'https://mcp.wix.com/mcp' } },
  { name: 'github', title: 'GitHub', desc: 'Repositories, issues and pull requests.', cat: 'code', cfg: { url: 'https://api.githubcopilot.com/mcp/' } },
  { name: 'gitlab', title: 'GitLab', desc: 'Projects, merge requests and pipelines on gitlab.com.', cat: 'code', cfg: { url: 'https://gitlab.com/api/v4/mcp' } },
  { name: 'sentry', title: 'Sentry', desc: 'Issues, errors and performance data from Sentry.', cat: 'code', cfg: { url: 'https://mcp.sentry.dev/mcp' } },
  { name: 'vercel', title: 'Vercel', desc: 'Deployments, projects and logs on Vercel.', cat: 'code', cfg: { url: 'https://mcp.vercel.com' } },
  { name: 'netlify', title: 'Netlify', desc: 'Create, deploy and manage Netlify sites.', cat: 'code', cfg: { url: 'https://netlify-mcp.netlify.app/mcp' } },
  { name: 'supabase', title: 'Supabase', desc: 'Manage projects, tables and SQL in Supabase.', cat: 'code', cfg: { url: 'https://mcp.supabase.com/mcp' } },
  { name: 'neon', title: 'Neon', desc: 'Serverless Postgres projects and branches.', cat: 'code', cfg: { url: 'https://mcp.neon.tech/mcp' } },
  { name: 'cloudflare', title: 'Cloudflare', desc: 'Workers, DNS and account resources.', cat: 'code', cfg: { url: 'https://mcp.cloudflare.com/mcp' } },
  { name: 'huggingface', title: 'Hugging Face', desc: 'Models, datasets, Spaces and papers.', cat: 'code', cfg: { url: 'https://huggingface.co/mcp' } },
  { name: 'context7', title: 'Context7', desc: 'Up-to-date library and framework documentation.', cat: 'code', color: '#0f9d58', cfg: { url: 'https://mcp.context7.com/mcp' } },
  { name: 'jam', title: 'Jam', desc: 'Bug reports with console logs and network requests.', cat: 'code', color: '#e14e2b', cfg: { url: 'https://mcp.jam.dev/mcp' } },
  { name: 'amplitude', title: 'Amplitude', desc: 'Product analytics charts and cohorts.', cat: 'data', color: '#1e61f0', cfg: { url: 'https://mcp.amplitude.com/mcp' } },
  { name: 'attio', title: 'Attio', desc: 'CRM records, lists and notes in Attio.', cat: 'sales', color: '#111', cfg: { url: 'https://mcp.attio.com/mcp' } },
  { name: 'stripe', title: 'Stripe', desc: 'Customers, payments and products in Stripe.', cat: 'commerce', cfg: { url: 'https://mcp.stripe.com' } },
  { name: 'paypal', title: 'PayPal', desc: 'Invoices, orders and transactions.', cat: 'commerce', cfg: { url: 'https://mcp.paypal.com/mcp' } },
  { name: 'square', title: 'Square', desc: 'Payments, catalog and customers on Square.', cat: 'commerce', cfg: { url: 'https://mcp.squareup.com/mcp' } },
  { name: 'todoist', title: 'Todoist', desc: 'Tasks, projects and due dates in Todoist.', cat: 'productivity', color: '#e44332', cfg: { url: 'https://ai.todoist.net/mcp' } },
  { name: 'coda', title: 'Coda', desc: 'Read and edit Coda docs and tables.', cat: 'productivity', color: '#f46a54', cfg: { url: 'https://coda.io/apis/mcp' } },
  { name: 'cal-com', title: 'Cal.com', desc: 'Bookings, event types and availability.', cat: 'productivity', color: '#111', cfg: { url: 'https://mcp.cal.com/mcp' } },
  { name: 'make', title: 'Make', desc: 'Run Make scenarios and automations.', cat: 'productivity', color: '#6d00cc', cfg: { url: 'https://mcp.make.com' } },
  { name: 'pipedream', title: 'Pipedream', desc: 'Actions across 2,800+ APIs through Pipedream.', cat: 'productivity', color: '#28c76f', cfg: { url: 'https://mcp.pipedream.net/v2' } },
  { name: 'egnyte', title: 'Egnyte', desc: 'Search and read files in Egnyte.', cat: 'productivity', color: '#00968f', cfg: { url: 'https://mcp-server.egnyte.com/mcp' } },
  { name: 'guru', title: 'Guru', desc: 'Answers from your team knowledge base.', cat: 'productivity', color: '#6e4ef2', cfg: { url: 'https://mcp.api.getguru.com/mcp' } },
  { name: 'jotform', title: 'Jotform', desc: 'Forms and submissions in Jotform.', cat: 'productivity', color: '#ff6100', cfg: { url: 'https://mcp.jotform.com/' } },
  { name: 'fireflies', title: 'Fireflies', desc: 'Meeting transcripts and summaries.', cat: 'productivity', color: '#e1306c', cfg: { url: 'https://api.fireflies.ai/mcp' } },
  { name: 'otter', title: 'Otter.ai', desc: 'Meeting notes and transcripts from Otter.', cat: 'productivity', color: '#1b5fff', cfg: { url: 'https://mcp.otter.ai/mcp' } },
  { name: 'tldv', title: 'tl;dv', desc: 'Recorded meetings, notes and highlights.', cat: 'productivity', color: '#5b3df5', cfg: { url: 'https://mcp.tldv.io/mcp' } },
  { name: 'circleback', title: 'Circleback', desc: 'Meeting notes, action items and transcripts.', cat: 'productivity', color: '#111', cfg: { url: 'https://app.circleback.ai/api/mcp' } },
  { name: 'krisp', title: 'Krisp', desc: 'Meeting notes and transcripts from Krisp.', cat: 'productivity', color: '#111', cfg: { url: 'https://mcp.krisp.ai/mcp' } },
  { name: 'mailchimp', title: 'Mailchimp', desc: 'Audiences, campaigns and reports.', cat: 'communication', color: '#ffe01b', cfg: { url: 'https://mcp.mailchimp.com/mcp' } },
  { name: 'framer', title: 'Framer', desc: 'Edit Framer sites, pages and CMS.', cat: 'design', color: '#111', cfg: { url: 'https://mcp.framer.com/mcp' } },
  { name: 'gamma', title: 'Gamma', desc: 'Generate decks, docs and web pages.', cat: 'design', color: '#7b5cff', cfg: { url: 'https://mcp.gamma.app/mcp' } },
  { name: 'lucid', title: 'Lucid', desc: 'Lucidchart and Lucidspark diagrams.', cat: 'design', color: '#f96b13', cfg: { url: 'https://mcp.lucid.app/mcp' } },
  { name: 'excalidraw', title: 'Excalidraw', desc: 'Sketch hand-drawn diagrams.', cat: 'design', color: '#6965db', cfg: { url: 'https://mcp.excalidraw.com/mcp' } },
  { name: 'tldraw', title: 'tldraw', desc: 'Draw on an infinite canvas.', cat: 'design', color: '#111', cfg: { url: 'https://mcp.tldraw.com/mcp' } },
  { name: 'cloudinary', title: 'Cloudinary', desc: 'Upload, find and transform media assets.', cat: 'design', color: '#3448c5', cfg: { url: 'https://asset-management.mcp.cloudinary.com/mcp' } },
  { name: 'vimeo', title: 'Vimeo', desc: 'Videos, folders and showcases.', cat: 'design', color: '#17d5ff', cfg: { url: 'https://mcp.vimeo.com/mcp' } },
  { name: 'heygen', title: 'HeyGen', desc: 'Make AI avatar videos.', cat: 'design', color: '#111', cfg: { url: 'https://mcp.heygen.com/mcp' } },
  { name: 'wordpress', title: 'WordPress.com', desc: 'Posts, pages and site stats.', cat: 'design', color: '#21759b', cfg: { url: 'https://public-api.wordpress.com/wpcom/v2/mcp/v1' } },
  { name: 'buildkite', title: 'Buildkite', desc: 'Pipelines, builds and job logs.', cat: 'code', color: '#14cc80', cfg: { url: 'https://mcp.buildkite.com/mcp' } },
  { name: 'semgrep', title: 'Semgrep', desc: 'Scan code for security issues.', cat: 'code', color: '#00ab6e', cfg: { url: 'https://mcp.semgrep.ai/mcp' } },
  { name: 'socket', title: 'Socket', desc: 'Check npm and PyPI packages for supply-chain risk.', cat: 'code', color: '#c93cd7', cfg: { url: 'https://mcp.socket.dev/' } },
  { name: 'stytch', title: 'Stytch', desc: 'Manage Stytch auth projects.', cat: 'code', color: '#19303d', cfg: { url: 'https://mcp.stytch.dev/mcp' } },
  { name: 'clerk', title: 'Clerk', desc: 'Clerk docs and SDK snippets.', cat: 'code', color: '#6c47ff', cfg: { url: 'https://mcp.clerk.com/mcp' } },
  { name: 'sanity', title: 'Sanity', desc: 'Query and edit Sanity content.', cat: 'code', color: '#f03e2f', cfg: { url: 'https://mcp.sanity.io' } },
  { name: 'prisma', title: 'Prisma Postgres', desc: 'Create and manage Prisma Postgres databases.', cat: 'code', color: '#2d3748', cfg: { url: 'https://mcp.prisma.io/mcp' } },
  { name: 'mongodb', title: 'MongoDB Atlas', desc: 'Clusters, databases and queries in Atlas.', cat: 'code', color: '#00684a', cfg: { url: 'https://mcp.mongodb.com/mcp' } },
  { name: 'convex', title: 'Convex', desc: 'Convex docs and guidance.', cat: 'code', color: '#ee342f', cfg: { url: 'https://mcp.convex.dev/mcp' } },
  { name: 'railway', title: 'Railway', desc: 'Deploy and manage Railway services.', cat: 'code', color: '#111', cfg: { url: 'https://mcp.railway.com' } },
  { name: 'replicate', title: 'Replicate', desc: 'Run AI models on Replicate.', cat: 'code', color: '#111', cfg: { url: 'https://mcp.replicate.com/mcp' } },
  { name: 'launchdarkly', title: 'LaunchDarkly', desc: 'Feature flags and environments.', cat: 'code', color: '#405bff', cfg: { url: 'https://mcp.launchdarkly.com/mcp' } },
  { name: 'honeycomb', title: 'Honeycomb', desc: 'Query traces and events.', cat: 'code', color: '#f5a623', cfg: { url: 'https://mcp.honeycomb.io/mcp' } },
  { name: 'pagerduty', title: 'PagerDuty', desc: 'Incidents, services and on-call schedules.', cat: 'code', color: '#06ac38', cfg: { url: 'https://mcp.pagerduty.com/mcp' } },
  { name: 'cloudflare-observability', title: 'Cloudflare Observability', desc: 'Worker logs and analytics.', cat: 'code', logo: 'cloudflare', cfg: { url: 'https://observability.mcp.cloudflare.com/mcp' } },
  { name: 'cloudflare-bindings', title: 'Cloudflare Bindings', desc: 'KV, R2, D1 and Workers resources.', cat: 'code', logo: 'cloudflare', cfg: { url: 'https://bindings.mcp.cloudflare.com/mcp' } },
  { name: 'cloudflare-docs', title: 'Cloudflare Docs', desc: 'Search Cloudflare documentation.', cat: 'code', logo: 'cloudflare', cfg: { url: 'https://docs.mcp.cloudflare.com/mcp' } },
  { name: 'deepwiki', title: 'DeepWiki', desc: 'Ask questions about any public GitHub repo.', cat: 'code', color: '#2563eb', cfg: { url: 'https://mcp.deepwiki.com/mcp' } },
  { name: 'openai-docs', title: 'OpenAI Docs', desc: 'Search OpenAI developer documentation.', cat: 'code', color: '#111', cfg: { url: 'https://developers.openai.com/mcp' } },
  { name: 'microsoft-learn', title: 'Microsoft Learn', desc: 'Search Microsoft and Azure documentation.', cat: 'code', color: '#0078d4', cfg: { url: 'https://learn.microsoft.com/api/mcp' } },
  { name: 'aws-knowledge', title: 'AWS Knowledge', desc: 'Search AWS documentation and guidance.', cat: 'code', color: '#ff9900', cfg: { url: 'https://knowledge-mcp.global.api.aws' } },
  { name: 'mixpanel', title: 'Mixpanel', desc: 'Events, funnels and retention reports.', cat: 'data', color: '#7856ff', cfg: { url: 'https://mcp.mixpanel.com/mcp' } },
  { name: 'hex', title: 'Hex', desc: 'Search and run Hex projects.', cat: 'data', color: '#473982', cfg: { url: 'https://app.hex.tech/mcp' } },
  { name: 'motherduck', title: 'MotherDuck', desc: 'Query DuckDB databases in MotherDuck.', cat: 'data', color: '#ffde00', cfg: { url: 'https://api.motherduck.com/mcp' } },
  { name: 'statsig', title: 'Statsig', desc: 'Experiments, gates and metrics.', cat: 'data', color: '#194b7d', cfg: { url: 'https://api.statsig.com/v1/mcp' } },
  { name: 'ahrefs', title: 'Ahrefs', desc: 'SEO keywords, backlinks and rankings.', cat: 'data', color: '#ff8800', cfg: { url: 'https://api.ahrefs.com/mcp/mcp' } },
  { name: 'zendesk', title: 'Zendesk', desc: 'Tickets, users and help center articles.', cat: 'sales', color: '#03363d', cfg: { url: 'https://mcp.zendesk.com/mcp' } },
  { name: 'close', title: 'Close', desc: 'Leads, opportunities and calls in Close CRM.', cat: 'sales', color: '#2b6cf5', cfg: { url: 'https://mcp.close.com/mcp' } },
  { name: 'apollo', title: 'Apollo.io', desc: 'Find people and companies, manage sequences.', cat: 'sales', color: '#f5c518', cfg: { url: 'https://mcp.apollo.io/mcp' } },
  { name: 'common-room', title: 'Common Room', desc: 'Community and buyer signals.', cat: 'sales', color: '#111', cfg: { url: 'https://mcp.commonroom.io/mcp' } },
  { name: 'klaviyo', title: 'Klaviyo', desc: 'Email and SMS marketing data.', cat: 'sales', color: '#111', cfg: { url: 'https://mcp.klaviyo.com/mcp' } },
  { name: 'mercury', title: 'Mercury', desc: 'Bank accounts and transactions (read-only).', cat: 'commerce', color: '#5266eb', cfg: { url: 'https://mcp.mercury.com/mcp' } },
  { name: 'ramp', title: 'Ramp', desc: 'Card spend, bills and reimbursements.', cat: 'commerce', color: '#e4f222', cfg: { url: 'https://ramp-mcp-remote.ramp.com/mcp' } },
  { name: 'instacart', title: 'Instacart', desc: 'Build grocery carts and recipe lists.', cat: 'commerce', color: '#0aad0a', cfg: { url: 'https://mcp.instacart.com/mcp' } },
  { name: 'tavily', title: 'Tavily', desc: 'Web search and extraction built for agents.', cat: 'web', color: '#111', cfg: { url: 'https://mcp.tavily.com/mcp' } },
  { name: 'parallel', title: 'Parallel Search', desc: 'Web search for agents.', cat: 'web', color: '#111', cfg: { url: 'https://search-mcp.parallel.ai/mcp' } },
  { name: 'brightdata', title: 'Bright Data', desc: 'Scrape sites and search without getting blocked.', cat: 'web', color: '#3d7ffc', cfg: { url: 'https://mcp.brightdata.com/mcp' } },
  { name: 'hyperbrowser', title: 'Hyperbrowser', desc: 'Cloud browsers for scraping and automation.', cat: 'web', color: '#111', cfg: { url: 'https://mcp.hyperbrowser.ai/mcp' } },
  { name: 'browser', title: 'Browser', desc: 'Bot이 실제 브라우저를 열어 클릭·입력·스크린샷을 합니다.', descKey: 'apps.desc.browser', cat: 'web', cfg: { command: 'npx', args: ['-y', '@playwright/mcp@0.0.83'] } },
  { name: 'exa', title: 'Exa', desc: 'Neural web search and content retrieval.', cat: 'web', color: '#1f40ed', cfg: { url: 'https://mcp.exa.ai/mcp' } },
  { name: 'firecrawl', title: 'Firecrawl', desc: 'Scrape and crawl websites into clean markdown.', cat: 'web', color: '#ff4c00', secret: 'FIRECRAWL_API_KEY', help: 'https://www.firecrawl.dev/app/api-keys', cfg: { command: 'npx', args: ['-y', 'firecrawl-mcp@3.28.2'], env: { FIRECRAWL_API_KEY: '${FIRECRAWL_API_KEY}' } } },
  { name: 'brave', title: 'Brave Search', desc: 'Private web, news and image search.', cat: 'web', secret: 'BRAVE_API_KEY', help: 'https://api-dashboard.search.brave.com/app/keys', cfg: { command: 'npx', args: ['-y', '@brave/brave-search-mcp-server@2.1.4'], env: { BRAVE_API_KEY: '${BRAVE_API_KEY}' } } },
  { name: 'filesystem', title: 'Files', color: '#4a90e2', desc: '내 데스크탑 폴더의 파일을 읽고 씁니다.', descKey: 'apps.desc.filesystem', cat: 'productivity', cfg: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem@2026.8.31', '${HOME}/Desktop'] } },
  { name: 'memory', title: 'Knowledge Graph', desc: '대화를 넘어 유지되는 지식 그래프 메모리.', descKey: 'apps.desc.memory', cat: 'productivity', color: '#7c5cff', cfg: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-memory@2026.8.31'] } },
];
const MAIN_CATS: AppCat[] = ['productivity', 'communication', 'design', 'code'];
const MORE_CATS: AppCat[] = ['data', 'sales', 'commerce', 'web', 'skills', 'custom'];
const catLabel = (c: AppCat) => t(`apps.cat.${c}`);
const itemDesc = (c: CatalogItem) => (c.descKey ? t(c.descKey) : c.desc);

let S: Broadcast;
let view: 'catalog' | 'connected' | Page | null = null; // null while closed; 'catalog' | 'connected' | a function returning [head, body]
let cat: AppCat = 'all';
let query = '';

const catalogOf = (server: McpServer) => CATALOG.find((c) => c.name === server.name);

// The service's own icon on a white tile, or the first letter on a color.
export function appTile(item: Tile | null | undefined, size = 50): HTMLElement {
  const src = LOGOS[item?.logo || item?.name || ''];
  const style = `width:${size}px;height:${size}px;border-radius:${Math.round(size * 0.26)}px`;
  const glyph = Math.round(size * 0.62);
  if (src) return h('div', { class: 'tile logo', style }, h('img', { src, width: glyph, height: glyph, alt: '' }));
  const title = item?.title || item?.name || '?';
  return h('div', { class: 'tile', style: `${style};background:${item?.color || '#8b8b8b'};font-size:${Math.round(size * 0.42)}px` }, title[0].toUpperCase());
}
export const serverTile = (server: McpServer, size?: number): HTMLElement => appTile(catalogOf(server) || { name: server.name }, size);

export function openApps(which: 'catalog' | 'connected' = 'catalog'): void {
  view = which;
  cat = 'all';
  query = '';
  openModal(h('div', { class: 'modal apps' }), () => { view = null; });
  draw();
}

export function renderApps(state: Broadcast): void {
  S = state;
  if (view && $('#overlay .apps') && !$('#overlay .apps').contains(document.activeElement)) draw();
}

const statusOf = (server: McpServer) => S.mcpStatus[server.id]?.status;
const needsLogin = (server: McpServer) => statusOf(server) === 'auth';
// Enabled servers the user has to do something about: sign in or fix an error.
const troubled = () => S.mcpServers.filter((s) => s.enabled && ['auth', 'error', 'invalid'].includes(statusOf(s) || ''));
const working = () => S.mcpServers.filter((s) => s.enabled && statusOf(s) === 'connected');
let armed = ''; // id of the server whose delete button was clicked once

// Add, try without a token, open the browser only if the app asks.
async function connect(serverId: string, item?: CatalogItem) {
  toast(t('apps.connecting'));
  const res = await act('connectApp', serverId);
  const provider = res?.needsClient;
  if (provider) return subPage(() => clientPage(provider, item || {}, serverId));
  if (res?.connected) toast(t('apps.connected'));
}

async function addCatalog(item: CatalogItem): Promise<void> {
  const { secret } = item;
  if (secret && !S.secretNames.includes(secret)) return subPage(() => secretPage({ ...item, secret }));
  const existing = S.mcpServers.find((s) => s.name === item.name);
  const id = existing?.id || await act('addMcpServer', { name: item.name, ...item.cfg });
  if (id) connect(id, item);
}

function subPage(render: Page) {
  view = render;
  draw();
}
const back = () => { view = 'catalog'; draw(); };
const backBtn = () => h('button', { class: 'circle-btn', onclick: back }, h('span', { style: 'transform:rotate(180deg);display:inline-grid' }, icon('chevron', 16)));
const pageHead = (item: Tile, title: string) => h('div', { class: 'apps-title' }, h('div', { class: 'row' }, backBtn(), appTile(item, 32), h('h2', {}, title)));

function secretPage(item: CatalogItem & { secret: string }): [Child, Child] {
  const input = h('input', { class: 'field', type: 'password', placeholder: item.secret });
  setTimeout(() => input.focus());
  return [pageHead(item, t('apps.connectTitle', { title: item.title })), [
    h('p', { class: 'muted small' }, t('apps.secretDesc', { title: item.title, secret: item.secret })),
    item.help ? h('p', { class: 'small' }, h('a', { href: item.help, target: '_blank' }, t('apps.openKeyPage'))) : null,
    input,
    h('div', { class: 'btns' },
      h('button', { class: 'btn primary', onclick: async () => {
        if (!input.value) return;
        if (!await act('setSecret', item.secret, input.value)) return;
        await act('addMcpServer', { name: item.name, ...item.cfg });
        back();
      } }, t('settings.connect')),
      h('button', { class: 'btn', onclick: back }, t('ui.cancel'))),
  ]];
}

// Services that only accept pre-registered OAuth apps. Release builds ship OCTO
// CREW's own app for each (so "추가" just opens the browser); until then, or in
// a dev build, the user registers one once and every app of that service reuses it.
type Guide = { title: string; console: string; docs?: string; relay?: boolean; steps: MessageKey[] };
const GUIDES: Record<string, Guide> = {
  google: { title: 'Google', console: 'https://console.cloud.google.com/apis/credentials', docs: 'https://console.cloud.google.com/apis/library',
    steps: ['apps.guide.google.1', 'apps.guide.google.2'] },
  slack: { title: 'Slack', console: 'https://api.slack.com/apps', docs: 'https://docs.slack.dev/ai/mcp-server/', relay: true,
    steps: ['apps.guide.slack.1', 'apps.guide.slack.2', 'apps.guide.slack.3'] },
  github: { title: 'GitHub', console: 'https://github.com/settings/applications/new', docs: 'https://docs.github.com/apps/oauth-apps/building-oauth-apps/creating-an-oauth-app',
    steps: ['apps.guide.github.1', 'apps.guide.github.2'] },
  asana: { title: 'Asana', console: 'https://app.asana.com/0/my-apps', docs: 'https://developers.asana.com/docs/using-asanas-mcp-server', relay: true,
    steps: ['apps.guide.asana.1', 'apps.guide.asana.2'] },
  hubspot: { title: 'HubSpot', console: 'https://developers.hubspot.com/mcp', docs: 'https://developers.hubspot.com/mcp', relay: true,
    steps: ['apps.guide.hubspot.1', 'apps.guide.hubspot.2'] },
  box: { title: 'Box', console: 'https://app.box.com/developers/console', docs: 'https://developer.box.com/guides/box-mcp/remote/', relay: true,
    steps: ['apps.guide.box.1', 'apps.guide.box.2'] },
};

function clientPage(provider: string, item: Partial<CatalogItem>, serverId: string): [Child, Child] {
  const g: Guide = GUIDES[provider] || { title: provider, console: '', steps: ['apps.guide.default'] };
  const id = h('input', { class: 'field', placeholder: t('apps.clientId') });
  const secret = h('input', { class: 'field', type: 'password', placeholder: t('apps.clientSecret') });
  const copy = (text: string) => h('button', { class: 'copy', title: t('ui.copy'), onclick: () => { navigator.clipboard.writeText(text); toast(t('ui.copied')); } }, h('code', {}, text));
  const done = async (ok: boolean | undefined) => {
    if (!ok) return;
    back();
    connect(serverId, item as CatalogItem);
  };
  const ghCli = async () => {
    if (await act('githubFromCli', serverId)) { back(); toast(t('apps.ghCliConnected')); }
    else toast(t('apps.ghCliMissing'));
  };
  return [pageHead(item, t('apps.accountTitle', { title: g.title })), [
    h('p', { class: 'muted small' }, t('apps.oauthDesc', { title: g.title })),
    provider === 'github' ? h('div', { class: 'btns' }, h('button', { class: 'btn primary', onclick: ghCli }, t('apps.connectWithGhCli'))) : null,
    h('ol', { class: 'steps' },
      h('li', {}, g.console ? h('a', { href: g.console, target: '_blank' }, t('apps.devConsole', { title: g.title })) : t('apps.devConsoleFallback'), t('apps.redirectStep'), copy(g.relay ? S.oauthRelay : S.oauthRedirect), t('apps.redirectStepEnd')),
      ...g.steps.map((k) => h('li', {}, t(k)))),
    g.docs ? h('p', { class: 'small' }, h('a', { href: g.docs, target: '_blank' }, t('apps.viewOfficialDocs'))) : null,
    provider === 'google' ? h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: async () => done(await act('importGoogleClient')) }, icon('download', 15), t('apps.importJson'))) : null,
    h('div', { class: 'stack', style: 'margin-top:8px' }, id, secret,
      h('div', { class: 'btns' }, h('button', { class: 'btn primary', onclick: async () => done(await act('setOauthClient', provider, id.value, secret.value)) }, t('apps.saveAndLogin')))),
  ]];
}

function appItem({ tile, title, desc, added = false, onAdd, addLabel = t('apps.add') }: { tile: Node; title: string; desc: string; added?: boolean; onAdd?: () => void; addLabel?: string }) {
  return h('div', { class: 'app-item' },
    tile,
    h('div', { class: 'meta' }, h('div', { class: 'title ellipsis' }, title), h('div', { class: 'desc ellipsis' }, desc)),
    added ? h('span', { class: 'added' }, icon('check', 14), t('apps.added')) : h('button', { class: 'add-btn', onclick: onAdd }, addLabel));
}

function catalogItems(list: CatalogItem[]) {
  return h('div', { class: 'app-grid' }, list.map((item) => {
    const server = S.mcpServers.find((s) => s.name === item.name);
    const st = server && statusOf(server);
    const el = appItem({
      tile: appTile(item), title: item.title, desc: itemDesc(item),
      added: Boolean(server && st !== 'auth' && st !== 'error'),
      addLabel: st === 'auth' ? t('apps.loginNeeded') : st === 'error' ? t('apps.reconnect') : t('apps.add'),
      onAdd: () => (server ? connect(server.id, item) : addCatalog(item)),
    });
    if (st === 'auth' || st === 'error') el.querySelector('.add-btn')?.classList.add('attn');
    return el;
  }));
}

const iconTile = (name: string) => h('div', { class: 'tile logo', style: 'width:50px;height:50px;border-radius:13px' }, icon(name, 24));

function showPluginSkills(plugin: { name: string; skills: Pick<Skill, 'name' | 'description' | 'body'>[] } | undefined) {
  if (!plugin) return draw();
  openModal(dialog(t('settings.skillFullTitle'), plugin.skills.map(s => skillDetail(s, t('settings.skillSourcePlugin', { name: plugin.name }))),
    h('button', { class: 'btn', onclick: () => openApps('connected') }, t('apps.pluginBack')), 'wide'));
}

function skillItems(list: Skill[]) {
  return h('div', { class: 'app-grid' }, list.map((s) => appItem({ tile: iconTile('sparkle'), title: s.name, desc: s.description || t('apps.skillFallback'), added: true })));
}

function drawCatalog(head: Element, body: Element) {
  const search = h('input', { placeholder: t('apps.searchPlaceholder'), value: query, oninput: (e) => { query = e.target.value; drawCatalogBody(body); } });
  const enabled = working();
  const todo = troubled().length;
  const more: HTMLElement = h('button', { class: `cat${MORE_CATS.includes(cat) ? ' active' : ''}`, onclick: () => popover(more, MORE_CATS.map((c) => ({ label: catLabel(c), onclick: () => { cat = c; draw(); } }))) },
    MORE_CATS.includes(cat) ? catLabel(cat) : t('settings.more'), icon('down', 14));
  fill(head,
    h('div', { class: 'apps-title' },
      h('h2', {}, t('apps.title')),
      h('button', { class: 'connected-link', onclick: () => { view = 'connected'; draw(); } },
        h('span', { class: 'mini-tiles' }, enabled.slice(0, 4).map((s) => serverTile(s, 20))),
        enabled.length ? t('apps.connectedCount', { n: enabled.length }) : t('apps.connectedApps'),
        todo ? h('span', { class: 'attn-pill' }, t('apps.needsAttentionCount', { n: todo })) : null, icon('chevron', 14))),
    h('div', { class: 'search-row' },
      h('label', { class: 'search-box' }, icon('search', 16), search),
      h('button', { class: 'outline-btn', onclick: () => importTemplate() },
        h('span', { class: 'tpl-dot' }), t('apps.botTemplate'), icon('external', 14)),
      h('button', { class: 'outline-btn', onclick: () => { cat = 'custom'; draw(); } }, icon('plus', 14), t('apps.addManually'))),
    h('div', { class: 'cats' }, (['all', ...MAIN_CATS] as AppCat[]).map((c) => h('button', { class: `cat${cat === c ? ' active' : ''}`, onclick: () => { cat = c; draw(); } }, catLabel(c))), more),
  );
  drawCatalogBody(body);
}

function drawCatalogBody(body: Element): void {
  const q = query.trim().toLowerCase();
  const match = (...fields: (string | undefined)[]) => !q || fields.some((f) => f?.toLowerCase().includes(q));
  const apps = CATALOG.filter((c) => match(c.title, itemDesc(c), c.desc, c.name));
  const skills = S.skills.filter((s) => !s.disabled && match(s.name, s.description));
  const section = (title: string, content: Child, more?: AppCat): Child[] => [h('h3', {}, title, more ? h('button', { onclick: () => { cat = more; draw(); } }, t('apps.viewAll')) : null), content];

  if (cat === 'custom') return fill(body, ...customView());
  if (cat === 'skills') return fill(body, ...section(catLabel('skills'), skills.length ? skillItems(skills) : h('p', { class: 'muted small' }, t('apps.skillsEmpty'))));
  if (cat === 'rec') return fill(body, ...section(catLabel('rec'), catalogItems(apps.filter((a) => a.rec))));
  if (cat !== 'all') return fill(body, ...section(catLabel(cat), catalogItems(apps.filter((a) => a.cat === cat))));
  if (q) return fill(body, ...section(t('apps.appsHeading'), catalogItems(apps)), ...(skills.length ? section(catLabel('skills'), skillItems(skills)) : []));
  // Overview: each app once, under the first section that has it.
  const shown = new Set<string>();
  const take = (list: CatalogItem[], n: number) => { const out = list.filter((a) => !shown.has(a.name)).slice(0, n); out.forEach((a) => shown.add(a.name)); return out; };
  const recs = take(apps.filter((a) => a.rec), 6);
  fill(body,
    ...section(catLabel('rec'), catalogItems(recs), 'rec'),
    ...[...MAIN_CATS, ...MORE_CATS.slice(0, 4)].flatMap((c) => { const list = take(apps.filter((a) => a.cat === c), 4); return list.length ? section(catLabel(c), catalogItems(list), c) : []; }),
    ...section(catLabel('custom'), h('div', { class: 'app-grid' },
      appItem({ tile: iconTile('tool'), title: t('apps.customMcpTitle'), desc: t('apps.customMcpDesc'), onAdd: () => { cat = 'custom'; draw(); } }),
      appItem({ tile: iconTile('folder'), title: t('apps.customPluginTitle'), desc: t('apps.customPluginDesc'), onAdd: () => act('installPlugin').then(showPluginSkills), addLabel: t('apps.install') }))),
  );
}

function customView() {
  const json = h('textarea', { class: 'field', style: 'min-height:200px;font-family:ui-monospace,Menlo,monospace;font-size:12.5px', placeholder: '{\n  "mcpServers": {\n    "server": { "command": "npx", "args": ["-y", "pkg"], "env": { "TOKEN": "${MY_SECRET}" } },\n    "remote": { "url": "https://…/mcp", "headers": { "Authorization": "Bearer ${MY_SECRET}" } }\n  }\n}' });
  return [
    h('h3', {}, t('apps.mcpJsonTitle')),
    h('p', { class: 'muted small' }, t('apps.mcpJsonDesc')),
    json,
    h('div', { class: 'btns' }, h('button', { class: 'btn primary', onclick: async () => { if (json.value.trim() && (await act('addMcpJson', json.value)) !== undefined) { toast(t('apps.addedToast')); view = 'connected'; draw(); } } }, t('apps.add'))),
    h('h3', {}, t('apps.pluginsTitle')),
    h('p', { class: 'muted small' }, t('apps.pluginDesc')),
    h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => act('installPlugin').then(showPluginSkills) }, t('apps.installFromFolder'))),
  ];
}

function statusText(st: McpStatus): string {
  if (st.status === 'invalid') return t('apps.statusInvalid');
  if (st.status === 'auth') return t('apps.statusAuth');
  if (st.status === 'error') return t('apps.statusError', { error: st.error || '' });
  if (st.status === 'connected') return t('apps.statusConnected', { n: st.tools.length, tools: st.tools.slice(0, 6).join(', ') });
  return st.status === 'off' ? t('apps.statusOff') : t('apps.statusChecking');
}

function serverRow(s: McpServer, inPlugin = false) {
  const st: McpStatus = S.mcpStatus[s.id] || { status: s.enabled ? 'connecting' : 'off', tools: [] };
  const fix = s.enabled && (st.status === 'auth' || st.status === 'error');
  const del = inPlugin ? null : h('button', {
    class: armed === s.id ? 'btn danger small' : 'x', title: t('ui.delete'),
    onclick: () => confirmDelete(s.id, () => act('deleteMcpServer', s.id)),
  }, armed === s.id ? t('apps.confirmDelete') : '×');
  return h('div', { class: `row app-row${s.enabled ? '' : ' off'}` }, serverTile(s, 36),
    h('div', { class: 'grow' },
      h('div', { class: 'row' }, h('b', { class: 'ellipsis' }, catalogOf(s)?.title || s.name), h('span', { class: `status ${s.enabled ? st.status : 'off'}` })),
      h('div', { class: `small ellipsis ${fix || st.status === 'invalid' ? 'attn-text' : 'muted'}`, title: st.error || '' }, s.enabled ? statusText(st) : statusText({ status: 'off', tools: [] }))),
    fix ? h('button', { class: 'add-btn attn', onclick: () => connect(s.id, catalogOf(s)) }, st.status === 'auth' ? t('apps.login') : t('apps.reconnect'))
      : S.oauthConnected.includes(s.id) ? h('button', { class: 'add-btn', onclick: () => act('disconnectMcp', s.id) }, t('apps.logout')) : null,
    h('input', { type: 'checkbox', class: 'toggle', title: s.enabled ? t('apps.turnOff') : t('apps.turnOn'), checked: s.enabled, onchange: (e) => void Promise.resolve(act('updateMcpServer', s.id, { enabled: e.target.checked })).finally(draw) }),
    del);
}

// Delete takes a second click within 3 seconds.
function confirmDelete(id: string, run: () => unknown) {
  if (armed === id) { armed = ''; run(); return; }
  armed = id;
  draw();
  setTimeout(() => { if (armed === id) { armed = ''; draw(); } }, 3000);
}

function drawConnected(head: Element, body: Element) {
  fill(head, h('div', { class: 'apps-title' }, h('div', { class: 'row' }, backBtn(), h('h2', {}, t('apps.connectedApps'))),
    h('button', { class: 'outline-btn', onclick: () => { view = 'catalog'; cat = 'custom'; draw(); } }, icon('plus', 14), t('apps.addManually'))));
  const own = S.mcpServers.filter((s) => !S.plugins.some((p) => p.id === s.source));
  const todo = own.filter((s) => troubled().includes(s));
  const rest = own.filter((s) => !todo.includes(s));
  const group = (title: string, list: McpServer[], note?: string): Child[] => (list.length ? [title ? h('h3', {}, title) : null, note ? h('p', { class: 'muted small group-note' }, note) : null, h('div', { class: 'list' }, list.map((s) => serverRow(s)))] : []);
  fill(body,
    !S.mcpServers.length && !S.plugins.length ? h('div', { class: 'empty-apps' },
      h('p', {}, t('apps.emptyTitle')),
      h('p', { class: 'muted small' }, t('apps.emptyDesc')),
      h('button', { class: 'btn primary', onclick: back }, t('apps.browseApps'))) : null,
    ...group(t('apps.needsAttention'), todo, t('apps.needsAttentionDesc')),
    ...group(todo.length ? t('apps.appsHeading') : '', rest),
    S.plugins.length ? [h('h3', {}, t('apps.pluginsTitle')), h('div', { class: 'list' }, S.plugins.map((p) => {
      const servers = S.mcpServers.filter((s) => s.source === p.id);
      const skills = S.skills.filter((s) => s.source === p.id);
      return h('div', { class: 'plugin-card' },
        h('div', { class: 'row' },
          h('div', { class: 'tile logo', style: 'width:36px;height:36px;border-radius:10px' }, icon('folder', 18)),
          h('div', { class: 'grow' }, h('b', {}, p.name), h('div', { class: 'muted small ellipsis' }, p.description || p.path)),
          skills.length ? h('button', { class: 'btn', onclick: () => showPluginSkills({ name: p.name, skills }) }, t('settings.viewFull')) : null,
          h('input', { type: 'checkbox', class: 'toggle', checked: p.enabled, onchange: (e) => act('setPluginEnabled', p.id, e.target.checked).then(showPluginSkills) }),
          h('button', { class: armed === p.id ? 'btn danger small' : 'x', title: t('ui.delete'), onclick: () => confirmDelete(p.id, () => act('removePlugin', p.id)) }, armed === p.id ? t('apps.confirmDelete') : '×')),
        servers.length ? h('div', { class: 'plugin-servers' }, servers.map((s) => serverRow(s, true))) : null);
    }))] : null,
  );
}

const frame = () => [h('button', { class: 'close', onclick: closeModal }, icon('close', 20)), h('div', { class: 'apps-head' }), h('div', { class: 'apps-body' })];

function draw() {
  const root = document.querySelector<HTMLElement>('#overlay .apps');
  if (!root) return;
  if (!root.querySelector('.apps-body')) fill(root, ...frame());
  const head = $('#overlay .apps-head');
  const body = $('#overlay .apps-body');
  if (typeof view === 'function') {
    // Sub-pages hold typed input; only draw them once.
    if (root.dataset.page === String(view)) return;
    root.dataset.page = String(view);
    const [title, content] = view();
    fill(head, title);
    fill(body, content);
    return;
  }
  delete root.dataset.page;
  if (view === 'connected') drawConnected(head, body);
  else drawCatalog(head, body);
}
