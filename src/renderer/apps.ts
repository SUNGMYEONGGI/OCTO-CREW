// "앱 연결": a catalog of MCP servers and skills, plus custom MCP and plugins.
import type { Broadcast, McpServer, McpStatus, Skill } from '../shared/types';
import { h, fill, $, act, icon, dialog, skillDetail, openModal, closeModal, toast, popover, type Child } from './ui';
import { LOGOS } from './logos';

interface CatalogItem {
  name: string;
  title: string;
  desc: string;
  cat: string;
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
  { name: 'gmail', title: 'Gmail', desc: 'Search, read and draft emails in your Gmail inbox.', cat: '커뮤니케이션', rec: true, cfg: { url: 'https://gmailmcp.googleapis.com/mcp/v1' } },
  { name: 'google-calendar', title: 'Google Calendar', desc: 'See your schedule, events and free time.', cat: '생산성', rec: true, cfg: { url: 'https://calendarmcp.googleapis.com/mcp/v1' } },
  { name: 'google-drive', title: 'Google Drive', desc: 'Find and read files in your Drive.', cat: '생산성', cfg: { url: 'https://drivemcp.googleapis.com/mcp/v1' } },
  { name: 'google-docs', title: 'Google Docs', desc: 'Read and write Google Docs.', cat: '생산성', cfg: { url: 'https://docsmcp.googleapis.com/mcp/v1' } },
  { name: 'google-sheets', title: 'Google Sheets', desc: 'Read and update spreadsheets.', cat: '생산성', cfg: { url: 'https://sheetsmcp.googleapis.com/mcp/v1' } },
  { name: 'google-slides', title: 'Google Slides', desc: 'Read and build presentations.', cat: '생산성', cfg: { url: 'https://slidesmcp.googleapis.com/mcp/v1' } },
  { name: 'google-chat', title: 'Google Chat', desc: 'Read spaces and send messages in Google Chat.', cat: '커뮤니케이션', cfg: { url: 'https://chatmcp.googleapis.com/mcp/v1' } },
  { name: 'granola', title: 'Granola', desc: 'Your meetings in your workflow. Notes and transcripts.', cat: '생산성', color: '#5b8c3a', rec: true, cfg: { url: 'https://mcp.granola.ai/mcp' } },
  { name: 'postman', title: 'Postman', desc: 'Work with Postman from your agent: collections, APIs, environments.', cat: '코드', rec: true, cfg: { url: 'https://mcp.postman.com/mcp' } },
  { name: 'agentmail', title: 'AgentMail', desc: 'Email inboxes for agents. Create, send and receive.', cat: '커뮤니케이션', color: '#111', rec: true, cfg: { url: 'https://mcp.agentmail.to/mcp' } },
  { name: 'apify', title: 'Apify', desc: 'Official Apify actors for scraping and automation.', cat: '웹·리서치', color: '#246dff', rec: true, cfg: { url: 'https://mcp.apify.com' } },
  { name: 'grafana', title: 'Grafana Labs', desc: 'Dashboards, alerts and observability data.', cat: '데이터·분석', rec: true, cfg: { url: 'https://mcp.grafana.com/mcp' } },
  { name: 'posthog', title: 'PostHog', desc: 'Access PostHog analytics, feature flags and experiments.', cat: '데이터·분석', rec: true, cfg: { url: 'https://mcp.posthog.com/mcp' } },
  { name: 'notion', title: 'Notion', desc: 'Search Notion pages and databases, create and edit content.', cat: '생산성', cfg: { url: 'https://mcp.notion.com/mcp' } },
  { name: 'atlassian', title: 'Atlassian', desc: 'Jira issues and Confluence pages.', cat: '생산성', cfg: { url: 'https://mcp.atlassian.com/v1/mcp' } },
  { name: 'linear', title: 'Linear', desc: 'Issues, projects and cycles in Linear.', cat: '생산성', cfg: { url: 'https://mcp.linear.app/mcp' } },
  { name: 'airtable', title: 'Airtable', desc: 'Read and update bases, tables and records.', cat: '생산성', cfg: { url: 'https://mcp.airtable.com/mcp' } },
  { name: 'dropbox', title: 'Dropbox', desc: 'Find, read and organize Dropbox files.', cat: '생산성', cfg: { url: 'https://mcp.dropbox.com/mcp' } },
  { name: 'clickup', title: 'ClickUp', desc: 'Tasks, docs and goals in ClickUp.', cat: '생산성', cfg: { url: 'https://mcp.clickup.com/mcp' } },
  { name: 'monday', title: 'monday.com', desc: 'Boards, items and updates on monday.com.', cat: '생산성', color: '#ff3d57', cfg: { url: 'https://mcp.monday.com/mcp' } },
  { name: 'calendly', title: 'Calendly', desc: 'Scheduling links, events and invitees.', cat: '생산성', cfg: { url: 'https://mcp.calendly.com' } },
  { name: 'zapier', title: 'Zapier', desc: 'Run actions across thousands of apps with Zapier.', cat: '생산성', cfg: { url: 'https://mcp.zapier.com/api/mcp/mcp' } },
  { name: 'slack', title: 'Slack', desc: 'Read channels and threads, search and post messages.', cat: '커뮤니케이션', color: '#4a154b', cfg: { url: 'https://mcp.slack.com/mcp' } },
  { name: 'asana', title: 'Asana', desc: 'Tasks, projects and goals in Asana.', cat: '생산성', color: '#f06a6a', cfg: { url: 'https://mcp.asana.com/v2/mcp' } },
  { name: 'box', title: 'Box', desc: 'Search, read and organize Box files.', cat: '생산성', color: '#0061d5', cfg: { url: 'https://mcp.box.com' } },
  { name: 'hubspot', title: 'HubSpot', desc: 'Contacts, companies and deals in HubSpot.', cat: '영업·지원', color: '#ff7a59', cfg: { url: 'https://mcp.hubspot.com' } },
  { name: 'intercom', title: 'Intercom', desc: 'Conversations, contacts and help center.', cat: '커뮤니케이션', cfg: { url: 'https://mcp.intercom.com/mcp' } },
  { name: 'figma', title: 'Figma', desc: 'Turn designs into code with layout and style data.', cat: '디자인', cfg: { url: 'https://mcp.figma.com/mcp' } },
  { name: 'canva', title: 'Canva', desc: 'Create and edit Canva designs.', cat: '디자인', color: '#00c4cc', cfg: { url: 'https://mcp.canva.com/mcp' } },
  { name: 'miro', title: 'Miro', desc: 'Read and draw on Miro boards.', cat: '디자인', cfg: { url: 'https://mcp.miro.com/' } },
  { name: 'webflow', title: 'Webflow', desc: 'Sites, pages and CMS collections.', cat: '디자인', cfg: { url: 'https://mcp.webflow.com/mcp' } },
  { name: 'wix', title: 'Wix', desc: 'Build and manage Wix sites.', cat: '디자인', cfg: { url: 'https://mcp.wix.com/mcp' } },
  { name: 'github', title: 'GitHub', desc: 'Repositories, issues and pull requests.', cat: '코드', cfg: { url: 'https://api.githubcopilot.com/mcp/' } },
  { name: 'gitlab', title: 'GitLab', desc: 'Projects, merge requests and pipelines on gitlab.com.', cat: '코드', cfg: { url: 'https://gitlab.com/api/v4/mcp' } },
  { name: 'sentry', title: 'Sentry', desc: 'Issues, errors and performance data from Sentry.', cat: '코드', cfg: { url: 'https://mcp.sentry.dev/mcp' } },
  { name: 'vercel', title: 'Vercel', desc: 'Deployments, projects and logs on Vercel.', cat: '코드', cfg: { url: 'https://mcp.vercel.com' } },
  { name: 'netlify', title: 'Netlify', desc: 'Create, deploy and manage Netlify sites.', cat: '코드', cfg: { url: 'https://netlify-mcp.netlify.app/mcp' } },
  { name: 'supabase', title: 'Supabase', desc: 'Manage projects, tables and SQL in Supabase.', cat: '코드', cfg: { url: 'https://mcp.supabase.com/mcp' } },
  { name: 'neon', title: 'Neon', desc: 'Serverless Postgres projects and branches.', cat: '코드', cfg: { url: 'https://mcp.neon.tech/mcp' } },
  { name: 'cloudflare', title: 'Cloudflare', desc: 'Workers, DNS and account resources.', cat: '코드', cfg: { url: 'https://mcp.cloudflare.com/mcp' } },
  { name: 'huggingface', title: 'Hugging Face', desc: 'Models, datasets, Spaces and papers.', cat: '코드', cfg: { url: 'https://huggingface.co/mcp' } },
  { name: 'context7', title: 'Context7', desc: 'Up-to-date library and framework documentation.', cat: '코드', color: '#0f9d58', cfg: { url: 'https://mcp.context7.com/mcp' } },
  { name: 'jam', title: 'Jam', desc: 'Bug reports with console logs and network requests.', cat: '코드', color: '#e14e2b', cfg: { url: 'https://mcp.jam.dev/mcp' } },
  { name: 'amplitude', title: 'Amplitude', desc: 'Product analytics charts and cohorts.', cat: '데이터·분석', color: '#1e61f0', cfg: { url: 'https://mcp.amplitude.com/mcp' } },
  { name: 'attio', title: 'Attio', desc: 'CRM records, lists and notes in Attio.', cat: '영업·지원', color: '#111', cfg: { url: 'https://mcp.attio.com/mcp' } },
  { name: 'stripe', title: 'Stripe', desc: 'Customers, payments and products in Stripe.', cat: '결제·커머스', cfg: { url: 'https://mcp.stripe.com' } },
  { name: 'paypal', title: 'PayPal', desc: 'Invoices, orders and transactions.', cat: '결제·커머스', cfg: { url: 'https://mcp.paypal.com/mcp' } },
  { name: 'square', title: 'Square', desc: 'Payments, catalog and customers on Square.', cat: '결제·커머스', cfg: { url: 'https://mcp.squareup.com/mcp' } },
  { name: 'todoist', title: 'Todoist', desc: 'Tasks, projects and due dates in Todoist.', cat: '생산성', color: '#e44332', cfg: { url: 'https://ai.todoist.net/mcp' } },
  { name: 'coda', title: 'Coda', desc: 'Read and edit Coda docs and tables.', cat: '생산성', color: '#f46a54', cfg: { url: 'https://coda.io/apis/mcp' } },
  { name: 'cal-com', title: 'Cal.com', desc: 'Bookings, event types and availability.', cat: '생산성', color: '#111', cfg: { url: 'https://mcp.cal.com/mcp' } },
  { name: 'make', title: 'Make', desc: 'Run Make scenarios and automations.', cat: '생산성', color: '#6d00cc', cfg: { url: 'https://mcp.make.com' } },
  { name: 'pipedream', title: 'Pipedream', desc: 'Actions across 2,800+ APIs through Pipedream.', cat: '생산성', color: '#28c76f', cfg: { url: 'https://mcp.pipedream.net/v2' } },
  { name: 'egnyte', title: 'Egnyte', desc: 'Search and read files in Egnyte.', cat: '생산성', color: '#00968f', cfg: { url: 'https://mcp-server.egnyte.com/mcp' } },
  { name: 'guru', title: 'Guru', desc: 'Answers from your team knowledge base.', cat: '생산성', color: '#6e4ef2', cfg: { url: 'https://mcp.api.getguru.com/mcp' } },
  { name: 'jotform', title: 'Jotform', desc: 'Forms and submissions in Jotform.', cat: '생산성', color: '#ff6100', cfg: { url: 'https://mcp.jotform.com/' } },
  { name: 'fireflies', title: 'Fireflies', desc: 'Meeting transcripts and summaries.', cat: '생산성', color: '#e1306c', cfg: { url: 'https://api.fireflies.ai/mcp' } },
  { name: 'otter', title: 'Otter.ai', desc: 'Meeting notes and transcripts from Otter.', cat: '생산성', color: '#1b5fff', cfg: { url: 'https://mcp.otter.ai/mcp' } },
  { name: 'tldv', title: 'tl;dv', desc: 'Recorded meetings, notes and highlights.', cat: '생산성', color: '#5b3df5', cfg: { url: 'https://mcp.tldv.io/mcp' } },
  { name: 'circleback', title: 'Circleback', desc: 'Meeting notes, action items and transcripts.', cat: '생산성', color: '#111', cfg: { url: 'https://app.circleback.ai/api/mcp' } },
  { name: 'krisp', title: 'Krisp', desc: 'Meeting notes and transcripts from Krisp.', cat: '생산성', color: '#111', cfg: { url: 'https://mcp.krisp.ai/mcp' } },
  { name: 'mailchimp', title: 'Mailchimp', desc: 'Audiences, campaigns and reports.', cat: '커뮤니케이션', color: '#ffe01b', cfg: { url: 'https://mcp.mailchimp.com/mcp' } },
  { name: 'framer', title: 'Framer', desc: 'Edit Framer sites, pages and CMS.', cat: '디자인', color: '#111', cfg: { url: 'https://mcp.framer.com/mcp' } },
  { name: 'gamma', title: 'Gamma', desc: 'Generate decks, docs and web pages.', cat: '디자인', color: '#7b5cff', cfg: { url: 'https://mcp.gamma.app/mcp' } },
  { name: 'lucid', title: 'Lucid', desc: 'Lucidchart and Lucidspark diagrams.', cat: '디자인', color: '#f96b13', cfg: { url: 'https://mcp.lucid.app/mcp' } },
  { name: 'excalidraw', title: 'Excalidraw', desc: 'Sketch hand-drawn diagrams.', cat: '디자인', color: '#6965db', cfg: { url: 'https://mcp.excalidraw.com/mcp' } },
  { name: 'tldraw', title: 'tldraw', desc: 'Draw on an infinite canvas.', cat: '디자인', color: '#111', cfg: { url: 'https://mcp.tldraw.com/mcp' } },
  { name: 'cloudinary', title: 'Cloudinary', desc: 'Upload, find and transform media assets.', cat: '디자인', color: '#3448c5', cfg: { url: 'https://asset-management.mcp.cloudinary.com/mcp' } },
  { name: 'vimeo', title: 'Vimeo', desc: 'Videos, folders and showcases.', cat: '디자인', color: '#17d5ff', cfg: { url: 'https://mcp.vimeo.com/mcp' } },
  { name: 'heygen', title: 'HeyGen', desc: 'Make AI avatar videos.', cat: '디자인', color: '#111', cfg: { url: 'https://mcp.heygen.com/mcp' } },
  { name: 'wordpress', title: 'WordPress.com', desc: 'Posts, pages and site stats.', cat: '디자인', color: '#21759b', cfg: { url: 'https://public-api.wordpress.com/wpcom/v2/mcp/v1' } },
  { name: 'buildkite', title: 'Buildkite', desc: 'Pipelines, builds and job logs.', cat: '코드', color: '#14cc80', cfg: { url: 'https://mcp.buildkite.com/mcp' } },
  { name: 'semgrep', title: 'Semgrep', desc: 'Scan code for security issues.', cat: '코드', color: '#00ab6e', cfg: { url: 'https://mcp.semgrep.ai/mcp' } },
  { name: 'socket', title: 'Socket', desc: 'Check npm and PyPI packages for supply-chain risk.', cat: '코드', color: '#c93cd7', cfg: { url: 'https://mcp.socket.dev/' } },
  { name: 'stytch', title: 'Stytch', desc: 'Manage Stytch auth projects.', cat: '코드', color: '#19303d', cfg: { url: 'https://mcp.stytch.dev/mcp' } },
  { name: 'clerk', title: 'Clerk', desc: 'Clerk docs and SDK snippets.', cat: '코드', color: '#6c47ff', cfg: { url: 'https://mcp.clerk.com/mcp' } },
  { name: 'sanity', title: 'Sanity', desc: 'Query and edit Sanity content.', cat: '코드', color: '#f03e2f', cfg: { url: 'https://mcp.sanity.io' } },
  { name: 'prisma', title: 'Prisma Postgres', desc: 'Create and manage Prisma Postgres databases.', cat: '코드', color: '#2d3748', cfg: { url: 'https://mcp.prisma.io/mcp' } },
  { name: 'mongodb', title: 'MongoDB Atlas', desc: 'Clusters, databases and queries in Atlas.', cat: '코드', color: '#00684a', cfg: { url: 'https://mcp.mongodb.com/mcp' } },
  { name: 'convex', title: 'Convex', desc: 'Convex docs and guidance.', cat: '코드', color: '#ee342f', cfg: { url: 'https://mcp.convex.dev/mcp' } },
  { name: 'railway', title: 'Railway', desc: 'Deploy and manage Railway services.', cat: '코드', color: '#111', cfg: { url: 'https://mcp.railway.com' } },
  { name: 'replicate', title: 'Replicate', desc: 'Run AI models on Replicate.', cat: '코드', color: '#111', cfg: { url: 'https://mcp.replicate.com/mcp' } },
  { name: 'launchdarkly', title: 'LaunchDarkly', desc: 'Feature flags and environments.', cat: '코드', color: '#405bff', cfg: { url: 'https://mcp.launchdarkly.com/mcp' } },
  { name: 'honeycomb', title: 'Honeycomb', desc: 'Query traces and events.', cat: '코드', color: '#f5a623', cfg: { url: 'https://mcp.honeycomb.io/mcp' } },
  { name: 'pagerduty', title: 'PagerDuty', desc: 'Incidents, services and on-call schedules.', cat: '코드', color: '#06ac38', cfg: { url: 'https://mcp.pagerduty.com/mcp' } },
  { name: 'cloudflare-observability', title: 'Cloudflare Observability', desc: 'Worker logs and analytics.', cat: '코드', logo: 'cloudflare', cfg: { url: 'https://observability.mcp.cloudflare.com/mcp' } },
  { name: 'cloudflare-bindings', title: 'Cloudflare Bindings', desc: 'KV, R2, D1 and Workers resources.', cat: '코드', logo: 'cloudflare', cfg: { url: 'https://bindings.mcp.cloudflare.com/mcp' } },
  { name: 'cloudflare-docs', title: 'Cloudflare Docs', desc: 'Search Cloudflare documentation.', cat: '코드', logo: 'cloudflare', cfg: { url: 'https://docs.mcp.cloudflare.com/mcp' } },
  { name: 'deepwiki', title: 'DeepWiki', desc: 'Ask questions about any public GitHub repo.', cat: '코드', color: '#2563eb', cfg: { url: 'https://mcp.deepwiki.com/mcp' } },
  { name: 'openai-docs', title: 'OpenAI Docs', desc: 'Search OpenAI developer documentation.', cat: '코드', color: '#111', cfg: { url: 'https://developers.openai.com/mcp' } },
  { name: 'microsoft-learn', title: 'Microsoft Learn', desc: 'Search Microsoft and Azure documentation.', cat: '코드', color: '#0078d4', cfg: { url: 'https://learn.microsoft.com/api/mcp' } },
  { name: 'aws-knowledge', title: 'AWS Knowledge', desc: 'Search AWS documentation and guidance.', cat: '코드', color: '#ff9900', cfg: { url: 'https://knowledge-mcp.global.api.aws' } },
  { name: 'mixpanel', title: 'Mixpanel', desc: 'Events, funnels and retention reports.', cat: '데이터·분석', color: '#7856ff', cfg: { url: 'https://mcp.mixpanel.com/mcp' } },
  { name: 'hex', title: 'Hex', desc: 'Search and run Hex projects.', cat: '데이터·분석', color: '#473982', cfg: { url: 'https://app.hex.tech/mcp' } },
  { name: 'motherduck', title: 'MotherDuck', desc: 'Query DuckDB databases in MotherDuck.', cat: '데이터·분석', color: '#ffde00', cfg: { url: 'https://api.motherduck.com/mcp' } },
  { name: 'statsig', title: 'Statsig', desc: 'Experiments, gates and metrics.', cat: '데이터·분석', color: '#194b7d', cfg: { url: 'https://api.statsig.com/v1/mcp' } },
  { name: 'ahrefs', title: 'Ahrefs', desc: 'SEO keywords, backlinks and rankings.', cat: '데이터·분석', color: '#ff8800', cfg: { url: 'https://api.ahrefs.com/mcp/mcp' } },
  { name: 'zendesk', title: 'Zendesk', desc: 'Tickets, users and help center articles.', cat: '영업·지원', color: '#03363d', cfg: { url: 'https://mcp.zendesk.com/mcp' } },
  { name: 'close', title: 'Close', desc: 'Leads, opportunities and calls in Close CRM.', cat: '영업·지원', color: '#2b6cf5', cfg: { url: 'https://mcp.close.com/mcp' } },
  { name: 'apollo', title: 'Apollo.io', desc: 'Find people and companies, manage sequences.', cat: '영업·지원', color: '#f5c518', cfg: { url: 'https://mcp.apollo.io/mcp' } },
  { name: 'common-room', title: 'Common Room', desc: 'Community and buyer signals.', cat: '영업·지원', color: '#111', cfg: { url: 'https://mcp.commonroom.io/mcp' } },
  { name: 'klaviyo', title: 'Klaviyo', desc: 'Email and SMS marketing data.', cat: '영업·지원', color: '#111', cfg: { url: 'https://mcp.klaviyo.com/mcp' } },
  { name: 'mercury', title: 'Mercury', desc: 'Bank accounts and transactions (read-only).', cat: '결제·커머스', color: '#5266eb', cfg: { url: 'https://mcp.mercury.com/mcp' } },
  { name: 'ramp', title: 'Ramp', desc: 'Card spend, bills and reimbursements.', cat: '결제·커머스', color: '#e4f222', cfg: { url: 'https://ramp-mcp-remote.ramp.com/mcp' } },
  { name: 'instacart', title: 'Instacart', desc: 'Build grocery carts and recipe lists.', cat: '결제·커머스', color: '#0aad0a', cfg: { url: 'https://mcp.instacart.com/mcp' } },
  { name: 'tavily', title: 'Tavily', desc: 'Web search and extraction built for agents.', cat: '웹·리서치', color: '#111', cfg: { url: 'https://mcp.tavily.com/mcp' } },
  { name: 'parallel', title: 'Parallel Search', desc: 'Web search for agents.', cat: '웹·리서치', color: '#111', cfg: { url: 'https://search-mcp.parallel.ai/mcp' } },
  { name: 'brightdata', title: 'Bright Data', desc: 'Scrape sites and search without getting blocked.', cat: '웹·리서치', color: '#3d7ffc', cfg: { url: 'https://mcp.brightdata.com/mcp' } },
  { name: 'hyperbrowser', title: 'Hyperbrowser', desc: 'Cloud browsers for scraping and automation.', cat: '웹·리서치', color: '#111', cfg: { url: 'https://mcp.hyperbrowser.ai/mcp' } },
  { name: 'browser', title: 'Browser', desc: 'Bot이 실제 브라우저를 열어 클릭·입력·스크린샷을 합니다.', cat: '웹·리서치', cfg: { command: 'npx', args: ['-y', '@playwright/mcp@0.0.83'] } },
  { name: 'exa', title: 'Exa', desc: 'Neural web search and content retrieval.', cat: '웹·리서치', color: '#1f40ed', cfg: { url: 'https://mcp.exa.ai/mcp' } },
  { name: 'firecrawl', title: 'Firecrawl', desc: 'Scrape and crawl websites into clean markdown.', cat: '웹·리서치', color: '#ff4c00', secret: 'FIRECRAWL_API_KEY', help: 'https://www.firecrawl.dev/app/api-keys', cfg: { command: 'npx', args: ['-y', 'firecrawl-mcp@3.28.2'], env: { FIRECRAWL_API_KEY: '${FIRECRAWL_API_KEY}' } } },
  { name: 'brave', title: 'Brave Search', desc: 'Private web, news and image search.', cat: '웹·리서치', secret: 'BRAVE_API_KEY', help: 'https://api-dashboard.search.brave.com/app/keys', cfg: { command: 'npx', args: ['-y', '@brave/brave-search-mcp-server@2.1.4'], env: { BRAVE_API_KEY: '${BRAVE_API_KEY}' } } },
  { name: 'filesystem', title: 'Files', color: '#4a90e2', desc: '내 데스크탑 폴더의 파일을 읽고 씁니다.', cat: '생산성', cfg: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem@2026.8.31', '${HOME}/Desktop'] } },
  { name: 'memory', title: 'Knowledge Graph', desc: '대화를 넘어 유지되는 지식 그래프 메모리.', cat: '생산성', color: '#7c5cff', cfg: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-memory@2026.8.31'] } },
];
const MAIN_CATS = ['생산성', '커뮤니케이션', '디자인', '코드'];
const MORE_CATS = ['데이터·분석', '영업·지원', '결제·커머스', '웹·리서치', '스킬', '사용자 지정'];

let S: Broadcast;
let view: 'catalog' | 'connected' | Page | null = null; // null while closed; 'catalog' | 'connected' | a function returning [head, body]
let cat = '전체';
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
  cat = '전체';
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
  toast('연결하는 중…');
  const res = await act('connectApp', serverId);
  const provider = res?.needsClient;
  if (provider) return subPage(() => clientPage(provider, item || {}, serverId));
  if (res?.connected) toast('연결했어요');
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
  return [pageHead(item, `${item.title} 연결`), [
    h('p', { class: 'muted small' }, `${item.title}은 브라우저 로그인을 지원하지 않아 키가 필요해요. ${item.secret} 값을 입력하세요. 키체인에 암호화되어 저장되고 대화와 기록에는 가려져요.`),
    item.help ? h('p', { class: 'small' }, h('a', { href: item.help, target: '_blank' }, '키 발급 페이지 열기')) : null,
    input,
    h('div', { class: 'btns' },
      h('button', { class: 'btn primary', onclick: async () => {
        if (!input.value) return;
        if (!await act('setSecret', item.secret, input.value)) return;
        await act('addMcpServer', { name: item.name, ...item.cfg });
        back();
      } }, '연결'),
      h('button', { class: 'btn', onclick: back }, '취소')),
  ]];
}

// Services that only accept pre-registered OAuth apps. Release builds ship OCTO
// CREW's own app for each (so "추가" just opens the browser); until then, or in
// a dev build, the user registers one once and every app of that service reuses it.
type Guide = { title: string; console: string; docs?: string; relay?: boolean; steps: string[] };
const GUIDES: Record<string, Guide> = {
  google: { title: 'Google', console: 'https://console.cloud.google.com/apis/credentials', docs: 'https://console.cloud.google.com/apis/library',
    steps: ['웹 애플리케이션 OAuth 클라이언트를 만들고 "AI 에이전트에 사용"을 켜세요.', 'API 라이브러리에서 Gmail API, Gmail MCP 등 쓸 앱의 API를 사용 설정하세요.'] },
  slack: { title: 'Slack', console: 'https://api.slack.com/apps', docs: 'https://docs.slack.dev/ai/mcp-server/', relay: true,
    steps: ['Create New App으로 앱을 만들고 내 워크스페이스에 설치하세요.', 'OAuth & Permissions의 Redirect URLs에 위 주소를 넣으세요.', 'Basic Information의 Client ID와 Client Secret을 붙여넣으세요.'] },
  github: { title: 'GitHub', console: 'https://github.com/settings/applications/new', docs: 'https://docs.github.com/apps/oauth-apps/building-oauth-apps/creating-an-oauth-app',
    steps: ['New OAuth App을 만들고 Authorization callback URL에 위 주소를 넣으세요.', 'Client ID와 새로 만든 Client secret을 붙여넣으세요.'] },
  asana: { title: 'Asana', console: 'https://app.asana.com/0/my-apps', docs: 'https://developers.asana.com/docs/using-asanas-mcp-server', relay: true,
    steps: ['새 앱을 만들고 MCP 앱으로 설정한 뒤 Redirect URL에 위 주소를 넣으세요.', 'Client ID와 Client secret을 붙여넣으세요.'] },
  hubspot: { title: 'HubSpot', console: 'https://developers.hubspot.com/mcp', docs: 'https://developers.hubspot.com/mcp', relay: true,
    steps: ['개발자 계정에서 MCP 인증 앱을 만들고 Redirect URL에 위 주소를 넣으세요.', 'Client ID와 Client secret을 붙여넣으세요.'] },
  box: { title: 'Box', console: 'https://app.box.com/developers/console', docs: 'https://developer.box.com/guides/box-mcp/remote/', relay: true,
    steps: ['Box MCP 서버 통합을 만들고 Redirect URI에 위 주소를 넣으세요.', 'Client ID와 Client secret을 붙여넣으세요.'] },
};

function clientPage(provider: string, item: Partial<CatalogItem>, serverId: string): [Child, Child] {
  const g = GUIDES[provider] || { title: provider, console: '', steps: ['OAuth 앱을 만들고 Redirect URL에 위 주소를 넣으세요.'] };
  const id = h('input', { class: 'field', placeholder: '클라이언트 ID' });
  const secret = h('input', { class: 'field', type: 'password', placeholder: '클라이언트 보안 비밀번호' });
  const copy = (text: string) => h('button', { class: 'copy', title: '복사', onclick: () => { navigator.clipboard.writeText(text); toast('복사했어요'); } }, h('code', {}, text));
  const done = async (ok: boolean | undefined) => {
    if (!ok) return;
    back();
    connect(serverId, item as CatalogItem);
  };
  const ghCli = async () => {
    if (await act('githubFromCli', serverId)) { back(); toast('GitHub CLI 로그인으로 연결했어요'); }
    else toast('gh가 없거나 로그인돼 있지 않아요. 터미널에서 gh auth login을 먼저 하세요');
  };
  return [pageHead(item, `${g.title} 계정 연결`), [
    h('p', { class: 'muted small' }, `${g.title}는 등록된 OAuth 앱으로만 로그인할 수 있어요. 앱을 한 번 등록하면 다음부터는 "추가"를 누르면 바로 브라우저 로그인이 열려요.`),
    provider === 'github' ? h('div', { class: 'btns' }, h('button', { class: 'btn primary', onclick: ghCli }, 'GitHub CLI(gh) 로그인으로 바로 연결')) : null,
    h('ol', { class: 'steps' },
      h('li', {}, g.console ? h('a', { href: g.console, target: '_blank' }, `${g.title} 개발자 콘솔`) : '개발자 콘솔', '을 열고, 리디렉션 주소로 ', copy(g.relay ? S.oauthRelay : S.oauthRedirect), ' 를 쓰세요.'),
      ...g.steps.map((t) => h('li', {}, t))),
    g.docs ? h('p', { class: 'small' }, h('a', { href: g.docs, target: '_blank' }, '공식 안내 보기')) : null,
    provider === 'google' ? h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: async () => done(await act('importGoogleClient')) }, icon('download', 15), ' JSON 파일 불러오기')) : null,
    h('div', { class: 'stack', style: 'margin-top:8px' }, id, secret,
      h('div', { class: 'btns' }, h('button', { class: 'btn primary', onclick: async () => done(await act('setOauthClient', provider, id.value, secret.value)) }, '저장하고 로그인'))),
  ]];
}

function appItem({ tile, title, desc, added = false, onAdd, addLabel = '추가' }: { tile: Node; title: string; desc: string; added?: boolean; onAdd?: () => void; addLabel?: string }) {
  return h('div', { class: 'app-item' },
    tile,
    h('div', { class: 'meta' }, h('div', { class: 'title ellipsis' }, title), h('div', { class: 'desc ellipsis' }, desc)),
    added ? h('span', { class: 'added' }, icon('check', 14), '추가됨') : h('button', { class: 'add-btn', onclick: onAdd }, addLabel));
}

function catalogItems(list: CatalogItem[]) {
  return h('div', { class: 'app-grid' }, list.map((item) => {
    const server = S.mcpServers.find((s) => s.name === item.name);
    const st = server && statusOf(server);
    const el = appItem({
      tile: appTile(item), title: item.title, desc: item.desc,
      added: Boolean(server && st !== 'auth' && st !== 'error'),
      addLabel: st === 'auth' ? '로그인 필요' : st === 'error' ? '다시 연결' : '추가',
      onAdd: () => (server ? connect(server.id, item) : addCatalog(item)),
    });
    if (st === 'auth' || st === 'error') el.querySelector('.add-btn')?.classList.add('attn');
    return el;
  }));
}

const iconTile = (name: string) => h('div', { class: 'tile logo', style: 'width:50px;height:50px;border-radius:13px' }, icon(name, 24));

function showPluginSkills(plugin: { name: string; skills: Pick<Skill, 'name' | 'description' | 'body'>[] } | undefined) {
  if (!plugin) return draw();
  openModal(dialog('스킬 전문', plugin.skills.map(s => skillDetail(s, '플러그인 · ' + plugin.name)),
    h('button', { class: 'btn', onclick: () => openApps('connected') }, '플러그인으로 돌아가기'), 'wide'));
}

function skillItems(list: Skill[]) {
  return h('div', { class: 'app-grid' }, list.map((s) => appItem({ tile: iconTile('sparkle'), title: s.name, desc: s.description || '스킬', added: true })));
}

function drawCatalog(head: Element, body: Element) {
  const search = h('input', { placeholder: '앱 및 스킬 전체 검색', value: query, oninput: (e) => { query = e.target.value; drawCatalogBody(body); } });
  const enabled = working();
  const todo = troubled().length;
  const more: HTMLElement = h('button', { class: `cat${MORE_CATS.includes(cat) ? ' active' : ''}`, onclick: () => popover(more, MORE_CATS.map((c) => ({ label: c, onclick: () => { cat = c; draw(); } }))) },
    MORE_CATS.includes(cat) ? cat : '더보기', icon('down', 14));
  fill(head,
    h('div', { class: 'apps-title' },
      h('h2', {}, '앱 연결'),
      h('button', { class: 'connected-link', onclick: () => { view = 'connected'; draw(); } },
        h('span', { class: 'mini-tiles' }, enabled.slice(0, 4).map((s) => serverTile(s, 20))),
        enabled.length ? `${enabled.length}개 연결됨` : '연결된 앱',
        todo ? h('span', { class: 'attn-pill' }, `확인 필요 ${todo}`) : null, icon('chevron', 14))),
    h('div', { class: 'search-row' },
      h('label', { class: 'search-box' }, icon('search', 16), search),
      h('button', { class: 'outline-btn', onclick: async () => { const id = await act('importBot'); if (id) { closeModal(); window.app.select(id); } } },
        h('span', { class: 'tpl-dot' }), 'Bot 템플릿', icon('external', 14)),
      h('button', { class: 'outline-btn', onclick: () => { cat = '사용자 지정'; draw(); } }, icon('plus', 14), '직접 추가')),
    h('div', { class: 'cats' }, ['전체', ...MAIN_CATS].map((c) => h('button', { class: `cat${cat === c ? ' active' : ''}`, onclick: () => { cat = c; draw(); } }, c)), more),
  );
  drawCatalogBody(body);
}

function drawCatalogBody(body: Element): void {
  const q = query.trim().toLowerCase();
  const match = (...fields: (string | undefined)[]) => !q || fields.some((f) => f?.toLowerCase().includes(q));
  const apps = CATALOG.filter((c) => match(c.title, c.desc, c.name));
  const skills = S.skills.filter((s) => !s.disabled && match(s.name, s.description));
  const section = (title: string, content: Child, more?: string): Child[] => [h('h3', {}, title, more ? h('button', { onclick: () => { cat = more; draw(); } }, '모두 보기') : null), content];

  if (cat === '사용자 지정') return fill(body, ...customView());
  if (cat === '스킬') return fill(body, ...section('스킬', skills.length ? skillItems(skills) : h('p', { class: 'muted small' }, '설정 › 스킬에서 스킬을 만들거나 플러그인으로 설치하세요.')));
  if (cat === '맞춤 추천') return fill(body, ...section(cat, catalogItems(apps.filter((a) => a.rec))));
  if (cat !== '전체') return fill(body, ...section(cat, catalogItems(apps.filter((a) => a.cat === cat))));
  if (q) return fill(body, ...section('앱', catalogItems(apps)), ...(skills.length ? section('스킬', skillItems(skills)) : []));
  // Overview: each app once, under the first section that has it.
  const shown = new Set<string>();
  const take = (list: CatalogItem[], n: number) => { const out = list.filter((a) => !shown.has(a.name)).slice(0, n); out.forEach((a) => shown.add(a.name)); return out; };
  const recs = take(apps.filter((a) => a.rec), 6);
  fill(body,
    ...section('맞춤 추천', catalogItems(recs), '맞춤 추천'),
    ...[...MAIN_CATS, ...MORE_CATS.slice(0, 4)].flatMap((c) => { const list = take(apps.filter((a) => a.cat === c), 4); return list.length ? section(c, catalogItems(list), c) : []; }),
    ...section('사용자 지정', h('div', { class: 'app-grid' },
      appItem({ tile: iconTile('tool'), title: 'MCP 서버', desc: 'JSON 설정으로 MCP 서버를 직접 추가해요.', onAdd: () => { cat = '사용자 지정'; draw(); } }),
      appItem({ tile: iconTile('folder'), title: '플러그인', desc: '폴더에서 Claude Code/Cursor 플러그인을 설치해요.', onAdd: () => act('installPlugin').then(showPluginSkills), addLabel: '설치' }))),
  );
}

function customView() {
  const json = h('textarea', { class: 'field', style: 'min-height:200px;font-family:ui-monospace,Menlo,monospace;font-size:12.5px', placeholder: '{\n  "mcpServers": {\n    "이름": { "command": "npx", "args": ["-y", "패키지"], "env": { "TOKEN": "${MY_SECRET}" } },\n    "원격": { "url": "https://…/mcp", "headers": { "Authorization": "Bearer ${MY_SECRET}" } }\n  }\n}' });
  return [
    h('h3', {}, 'MCP 서버 JSON'),
    h('p', { class: 'muted small' }, 'Claude Desktop/Claude Code 형식 그대로 붙여넣으세요. 토큰은 설정 › 시크릿에 넣고 ${이름}으로 참조하세요. 원격 서버가 로그인을 요구하면 브라우저 로그인 창이 자동으로 열려요.'),
    json,
    h('div', { class: 'btns' }, h('button', { class: 'btn primary', onclick: async () => { if (json.value.trim() && (await act('addMcpJson', json.value)) !== undefined) { toast('추가했어요'); view = 'connected'; draw(); } } }, '추가')),
    h('h3', {}, '플러그인'),
    h('p', { class: 'muted small' }, 'MCP 서버와 스킬 묶음이에요. plugin.json 또는 .claude-plugin/plugin.json, .mcp.json, skills/*/SKILL.md 구조를 지원해요.'),
    h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => act('installPlugin').then(showPluginSkills) }, '폴더에서 설치')),
  ];
}

function statusText(st: McpStatus): string {
  if (st.status === 'invalid') return '이름이 겹치거나 올바르지 않아요. 중복 연결을 끄거나 다른 이름으로 다시 추가해 주세요.';
  if (st.status === 'auth') return '로그인해야 Bot이 쓸 수 있어요';
  if (st.status === 'error') return `연결 안 됨: ${st.error}`;
  if (st.status === 'connected') return `도구 ${st.tools.length}개 · ${st.tools.slice(0, 6).join(', ')}`;
  return st.status === 'off' ? '꺼짐: Bot이 쓰지 않아요' : '연결 확인 중…';
}

function serverRow(s: McpServer, inPlugin = false) {
  const st: McpStatus = S.mcpStatus[s.id] || { status: s.enabled ? 'connecting' : 'off', tools: [] };
  const fix = s.enabled && (st.status === 'auth' || st.status === 'error');
  const del = inPlugin ? null : h('button', {
    class: armed === s.id ? 'btn danger small' : 'x', title: '삭제',
    onclick: () => confirmDelete(s.id, () => act('deleteMcpServer', s.id)),
  }, armed === s.id ? '삭제할까요?' : '×');
  return h('div', { class: `row app-row${s.enabled ? '' : ' off'}` }, serverTile(s, 36),
    h('div', { class: 'grow' },
      h('div', { class: 'row' }, h('b', { class: 'ellipsis' }, catalogOf(s)?.title || s.name), h('span', { class: `status ${s.enabled ? st.status : 'off'}` })),
      h('div', { class: `small ellipsis ${fix || st.status === 'invalid' ? 'attn-text' : 'muted'}`, title: st.error || '' }, s.enabled ? statusText(st) : statusText({ status: 'off', tools: [] }))),
    fix ? h('button', { class: 'add-btn attn', onclick: () => connect(s.id, catalogOf(s)) }, st.status === 'auth' ? '로그인' : '다시 연결')
      : S.oauthConnected.includes(s.id) ? h('button', { class: 'add-btn', onclick: () => act('disconnectMcp', s.id) }, '로그아웃') : null,
    h('input', { type: 'checkbox', class: 'toggle', title: s.enabled ? '끄기' : '켜기', checked: s.enabled, onchange: (e) => void Promise.resolve(act('updateMcpServer', s.id, { enabled: e.target.checked })).finally(draw) }),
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
  fill(head, h('div', { class: 'apps-title' }, h('div', { class: 'row' }, backBtn(), h('h2', {}, '연결된 앱')),
    h('button', { class: 'outline-btn', onclick: () => { view = 'catalog'; cat = '사용자 지정'; draw(); } }, icon('plus', 14), '직접 추가')));
  const own = S.mcpServers.filter((s) => !S.plugins.some((p) => p.id === s.source));
  const todo = own.filter((s) => troubled().includes(s));
  const rest = own.filter((s) => !todo.includes(s));
  const group = (title: string, list: McpServer[], note?: string): Child[] => (list.length ? [title ? h('h3', {}, title) : null, note ? h('p', { class: 'muted small group-note' }, note) : null, h('div', { class: 'list' }, list.map((s) => serverRow(s)))] : []);
  fill(body,
    !S.mcpServers.length && !S.plugins.length ? h('div', { class: 'empty-apps' },
      h('p', {}, '아직 연결된 앱이 없어요'),
      h('p', { class: 'muted small' }, '앱을 연결하면 Bot이 메일, 일정, 문서 같은 내 계정의 정보를 쓸 수 있어요.'),
      h('button', { class: 'btn primary', onclick: back }, '앱 둘러보기')) : null,
    ...group('확인이 필요해요', todo, '아래 문제를 해결하면 Bot이 이 앱을 쓸 수 있어요.'),
    ...group(todo.length ? '앱' : '', rest),
    S.plugins.length ? [h('h3', {}, '플러그인'), h('div', { class: 'list' }, S.plugins.map((p) => {
      const servers = S.mcpServers.filter((s) => s.source === p.id);
      const skills = S.skills.filter((s) => s.source === p.id);
      return h('div', { class: 'plugin-card' },
        h('div', { class: 'row' },
          h('div', { class: 'tile logo', style: 'width:36px;height:36px;border-radius:10px' }, icon('folder', 18)),
          h('div', { class: 'grow' }, h('b', {}, p.name), h('div', { class: 'muted small ellipsis' }, p.description || p.path)),
          skills.length ? h('button', { class: 'btn', onclick: () => showPluginSkills({ name: p.name, skills }) }, '스킬 전문 보기') : null,
          h('input', { type: 'checkbox', class: 'toggle', checked: p.enabled, onchange: (e) => act('setPluginEnabled', p.id, e.target.checked).then(showPluginSkills) }),
          h('button', { class: armed === p.id ? 'btn danger small' : 'x', title: '삭제', onclick: () => confirmDelete(p.id, () => act('removePlugin', p.id)) }, armed === p.id ? '삭제할까요?' : '×')),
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
