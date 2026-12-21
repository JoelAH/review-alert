import type { Metadata } from 'next';
import Link from 'next/link';
import styles from './page.module.css';
import { FREE_APP_LIMIT, PRO_APP_LIMIT, FREE_REVIEW_LIMIT } from '@/lib/utils/planUtils';

export const metadata: Metadata = {
  title: { absolute: 'App Review Monitoring for AI Agents via MCP | ReviewQuest' },
  description: 'Preview AI agent access via MCP. Search Google Play, App Store and Chrome Web Store reviews, compare ratings and spot recurring bugs with read-only access.',
  alternates: { canonical: '/' },
};

const features = [
  { icon: '↗', title: 'Every store. One home.', text: 'Bring Chrome Web Store, Google Play, and App Store feedback into a single review feed. Less tab hopping, more perspective.', label: 'REVIEW AGGREGATION', className: styles.blue },
  { icon: '✳', title: 'Find the signal in the noise.', text: 'Explore sentiment and filter by rating, platform, or feedback category. See what’s working and what needs your attention.', label: 'FEEDBACK INSIGHTS', className: styles.peach },
  { icon: '⚑', title: 'Make feedback your next move.', text: 'Create quests from customer feedback, track your progress, and earn XP as you work toward a better product.', label: 'ACTIONABLE QUESTS', className: styles.green },
];
const faqs = [
  { question: 'How do I connect an AI agent to ReviewQuest?', answer: 'Agent access is in preview. Once enabled, add your app to ReviewQuest and start a connection from a registered MCP client using the server URL supplied for your workspace. Sign in to ReviewQuest, select the apps you want to share and approve access.' },
  { question: 'Can I use Claude or ChatGPT to search app reviews?', answer: 'Claude and ChatGPT connections require a registered client and an account with custom MCP connector access. Availability varies. Semantic search requires indexed reviews and has usage limits. You can also ask for recent reviews, rating counts and trends.' },
  { question: 'What can my agent see or change?', answer: 'Your agent can read reviews and search published documents for the apps you select. It cannot reply to reviews or change your data. Reduce or revoke access under Agent connections in your dashboard. Your agent provider may retain information already shared.' },
  { question: 'What is ReviewQuest?', answer: 'ReviewQuest is an app review monitoring and feedback management tool for independent developers and small teams. It brings app store reviews into one dashboard and helps you organize feedback into actionable quests.' },
  { question: 'Which app stores can I monitor?', answer: 'ReviewQuest supports Chrome Web Store, Google Play, and the Apple App Store. Add your app to bring its customer feedback into your review feed.' },
  { question: 'What can I do on the free plan?', answer: `The free plan lets you monitor ${FREE_APP_LIMIT} app and view ${FREE_REVIEW_LIMIT} reviews. You can upgrade to Pro when you need more apps and access to your full review history.` },
  { question: 'How do quests work?', answer: 'Quests help you turn feedback into work you can track. Create a quest for a bug, feature request, or improvement, update its status, and earn XP for completing it.' },
];

function Mark() { return <span className={styles.mark} aria-hidden="true">✳</span>; }
function Arrow() { return <span aria-hidden="true">↗</span>; }

function ProductPreview() {
  return <div className={styles.product} id="preview" aria-label="Illustrative ReviewQuest dashboard preview">
    <div className={styles.windowBar}><div className={styles.dots}><i /><i /><i /></div><span>YOUR FEEDBACK, IN FOCUS</span><span className={styles.demoLabel}>Sample workspace</span></div>
    <div className={styles.workspace}>
      <aside className={styles.sidebar} aria-hidden="true"><div className={styles.miniBrand}><Mark /> <strong>ReviewQuest</strong></div><span className={styles.workspaceLabel}>WORKSPACE</span><div className={styles.selected}>▤ <span>Review feed</span><small>24</small></div><div>⚑ <span>Quests</span></div><div>◴ <span>Your progress</span></div><div className={styles.sidebarBottom}><span className={styles.avatar}>JD</span><span>Jamie’s workspace<small>Free plan</small></span></div></aside>
      <div className={styles.feed}>
        <div className={styles.feedHeading}><div><span className={styles.eyebrow}>A LITTLE LISTENING GOES A LONG WAY</span><h2>Your review feed<span>.</span></h2><p>Good feedback. Great next steps.</p></div><span className={styles.appPill}>◈ &nbsp; All apps</span></div>
        <div className={styles.stats}><div><span>Total reviews</span><strong>128 <small>across your apps</small></strong></div><div><span>Average rating</span><strong>4.8 <small className={styles.stars}>★★★★★</small></strong></div><div><span>Active quests</span><strong>8 <small>ideas in motion</small></strong></div></div>
        <div className={styles.feedTabs}><strong>All reviews <span>24</span></strong><span>Feature requests</span><span>Bug reports</span></div>
        <article className={styles.review}><div className={styles.reviewTop}><span className={styles.avatar}>AL</span><div><strong>Alex L.</strong><small>Chrome Web Store · FocusTab</small></div><span className={styles.reviewTime}>2 hours ago</span></div><div className={styles.stars}>★★★★★</div><h3>My daily go-to. Just missing one thing…</h3><p>Love how simple this is! A dark mode would make those late-night work sessions so much better.</p><div className={styles.reviewBottom}><span className={styles.tag}>✧ Feature request</span><span className={styles.positive}>↗ Positive</span></div></article>
        <div className={styles.quest}><span className={styles.questIcon}>⚑</span><div><small>FEEDBACK → YOUR NEXT QUEST</small><strong>Bring dark mode to FocusTab</strong></div><span className={styles.xp}>+50 XP</span></div>
        <div className={styles.secondReview}><span className={styles.avatar}>MK</span><div><strong>“Finally, an app that gets out of my way.”</strong><small>Google Play · 5-star review</small></div><span className={styles.stars}>★★★★★</span></div>
      </div>
    </div>
    <div className={styles.previewFoot}><span><i /> From listening to building. All in one place.</span><span>Illustrative product preview</span></div>
  </div>;
}

export default function Home() {
  const structuredData = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'Organization', '@id': 'https://www.appreviewquest.com/#organization', name: 'ReviewQuest', url: 'https://www.appreviewquest.com' },
    { '@type': 'WebSite', '@id': 'https://www.appreviewquest.com/#website', name: 'ReviewQuest', url: 'https://www.appreviewquest.com', publisher: { '@id': 'https://www.appreviewquest.com/#organization' } },
    { '@type': 'SoftwareApplication', name: 'ReviewQuest', url: 'https://www.appreviewquest.com', applicationCategory: 'DeveloperApplication', operatingSystem: 'Web', description: metadata.description,
      featureList: ['App review monitoring', 'Read-only AI agent access via Model Context Protocol (MCP) in preview', 'Review search', 'Rating statistics and trends', 'Per-app permissions'], offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD', name: 'Free' } },
  ] };
  return <div className={styles.page}>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData).replace(/</g, '\\u003c') }} />
    <a href="#main-content" className="skip-link">Skip to main content</a>
    <header className={styles.header}><Link href="/" className={styles.brand} aria-label="ReviewQuest home"><Mark />ReviewQuest<span className={styles.brandDot}>.</span></Link><nav className={styles.nav} aria-label="Main navigation"><a href="#features">Features</a><a href="#agents">AI agents</a><a href="#pricing">Pricing</a></nav><div className={styles.navActions}><Link href="/login" className={styles.signin}>Log in</Link><Link href="/signup" className={styles.button}>Get started free <Arrow /></Link></div></header>
    <main id="main-content">
      <section className={styles.hero} aria-labelledby="hero-heading"><div className={styles.heroBadge}><span /> AI agents via MCP · Preview</div>
        <h1 id="hero-heading">Ask your AI agent<br />about <span className={styles.serif}>app reviews.</span><svg viewBox="0 0 180 20" aria-hidden="true"><path d="M4 13 Q80 -2 175 9 M30 18 Q90 9 152 15" /></svg></h1>
        <p>Bring Google Play, App Store and Chrome Web Store reviews into one dashboard.<br className={styles.desktopBreak} /> Preview how an AI agent can find recurring bugs and track ratings after a release.</p>
        <div className={styles.heroActions}><Link href="/signup" className={styles.button}>Get started free <Arrow /></Link><a href="#agents" className={styles.textLink}>See how agents work <span aria-hidden="true">↓</span></a></div>
        <div className={styles.heroNotes}><span>✓ Read-only access</span><span>✓ You choose which apps to share</span></div>
        <ProductPreview /></section>
      <section className={styles.stores} aria-label="Supported app stores"><p>THREE STORES. ZERO TAB HOPPING.</p><div><span><span className={styles.chromeIcon} aria-hidden="true">◉</span> Chrome Web Store</span><span><span className={styles.playIcon} aria-hidden="true">▶</span> Google Play</span><span><span className={styles.appleIcon} aria-hidden="true">A</span> App Store</span></div></section>
      <section id="agents" className={styles.workflow} aria-labelledby="agents-heading">
        <div>
          <span className={styles.eyebrow}>MODEL CONTEXT PROTOCOL (MCP)</span>
          <h2 id="agents-heading">Which bugs<br /> <span className={styles.serif}>keep coming back?</span></h2>
          <p>Connect a supported AI agent to search reviews, compare ratings and pull up the feedback behind a trend. Choose which apps it can read and revoke access anytime.</p>
          <a href="#connect" className={styles.textLink}>How to connect your agent ↓</a>
        </div>
        <article className={styles.agentExample}>
          <span className={styles.eyebrow}>EXAMPLE CONVERSATION · FOCUSTAB</span>
          <p>“Are people still reporting login freezes after Monday’s update?”</p>
          <small>Agent searched FocusTab reviews</small>
          <p>Yes. Two recent reviews describe a freeze after sign-in. Both mention switching accounts.</p>
          <blockquote>“Switched to my work account and the screen froze again.”<br /><small>Google Play · Tuesday · 2 stars</small></blockquote>
          <blockquote>“Login hangs when I switch profiles.”<br /><small>App Store · Thursday · 1 star</small></blockquote>
        </article>
      </section>
      <section className={styles.features} id="features" aria-labelledby="features-heading"><div className={styles.sectionHeading}><span className={styles.eyebrow}>LESS MONITORING. MORE MOMENTUM.</span><h2 id="features-heading">Big ideas start with<br />a little <span className={styles.serif}>listening.</span></h2><p>Your users have something to say. Give their feedback<br className={styles.desktopBreak} /> a place to become something great.</p></div><div className={styles.featureGrid}>{features.map(feature => <article className={`${styles.feature} ${feature.className}`} key={feature.title}><span className={styles.featureIcon} aria-hidden="true">{feature.icon}</span><span className={styles.eyebrow}>{feature.label}</span><h3>{feature.title}</h3><p>{feature.text}</p></article>)}</div></section>
      <section className={styles.workflow} id="how-it-works" aria-labelledby="workflow-heading"><div><span className={styles.eyebrow}>A SMALL ROUTINE. A BIG DIFFERENCE.</span><h2 id="workflow-heading">From “someone said”<br />to <span className={styles.serif}>“just shipped.”</span></h2><p>A feedback loop that fits the way you build.<br />Made for solo developers and small, ambitious teams.</p><Link href="/signup" className={styles.textLink}>Make your first move <Arrow /></Link></div><ol className={styles.steps}><li><span>01</span><div><h3>Add your app</h3><p>Connect your store listing and give your reviews a home.</p></div></li><li><span>02</span><div><h3>Find your next opportunity</h3><p>Browse your feed or ask your connected AI agent to find similar complaints across reviews.</p></div></li><li><span>03</span><div><h3>Turn it into a quest</h3><p>Track the work, earn XP, and keep the improvements coming.</p></div></li></ol></section>
      <section id="pricing" className={styles.pricing} aria-labelledby="pricing-heading"><div className={styles.sectionHeading}><span className={styles.eyebrow}>START SMALL. BUILD SOMETHING GREAT.</span><h2 id="pricing-heading">Room for your <span className={styles.serif}>next chapter.</span></h2><p>Start free. Upgrade when your feedback needs a little more space.</p></div><div className={styles.plans}><article className={styles.plan}><span className={styles.eyebrow}>THE FIRST CHAPTER</span><h3>Free</h3><p>For getting your feedback loop going.</p><div className={styles.price}>$0<span> / month</span></div><ul><li>Monitor {FREE_APP_LIMIT} app</li><li>View {FREE_REVIEW_LIMIT} reviews in your feed</li><li>Chrome, Google Play & App Store support</li><li>Your own review dashboard</li></ul><Link href="/signup" className={styles.outlineButton}>Get started free <Arrow /></Link></article><article className={`${styles.plan} ${styles.proPlan}`}><span className={styles.planBadge}>FOR YOUR GROWING PRODUCT</span><span className={styles.eyebrow}>KEEP THE MOMENTUM</span><h3>Pro</h3><p>More apps. More feedback. More possibility.</p><div className={styles.price}>$7<span> / month</span></div><ul><li>Monitor up to {PRO_APP_LIMIT} apps</li><li>Access your full review history</li><li>Feedback insights & filters</li><li>Quests to move your product forward</li></ul><Link href="/signup" className={styles.button}>Get started with Pro <Arrow /></Link><small>Create an account, then upgrade in your dashboard.</small></article></div></section>
      <section className={styles.faq} aria-labelledby="faq-heading"><div><span className={styles.eyebrow}>A FEW MORE THINGS</span><h2 id="faq-heading">Good <span className={styles.serif}>questions.</span><br />Clear answers.</h2></div><div>{faqs.map(faq => <details key={faq.question} id={faq === faqs[0] ? 'connect' : undefined} open={faq === faqs[0]}><summary>{faq.question}<span aria-hidden="true">+</span></summary><p>{faq.answer}</p></details>)}</div></section>
      <section className={styles.finalCta}><span className={styles.eyebrow}>YOUR NEXT CHAPTER STARTS HERE</span><h2>Your users are talking.<br /><span className={styles.serif}>Build what comes next.</span></h2><Link href="/signup" className={styles.button}>Start your quest — it’s free <Arrow /></Link><p>A little listening can go a long way.</p><span className={styles.ctaStar} aria-hidden="true">✳</span></section>
    </main>
    <footer className={styles.footer}><div><Link href="/" className={styles.brand}><Mark />ReviewQuest<span className={styles.brandDot}>.</span></Link><p>Good feedback. Better products.</p></div><nav aria-label="Footer navigation"><a href="#features">Features</a><a href="#pricing">Pricing</a><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link></nav><small>© {new Date().getFullYear()} ReviewQuest</small></footer>
  </div>;
}
