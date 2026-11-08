import type { Metadata } from 'next';
import Link from 'next/link';
import styles from './page.module.css';
import { FREE_APP_LIMIT, PRO_APP_LIMIT, FREE_REVIEW_LIMIT } from '@/lib/utils/planUtils';

export const metadata: Metadata = {
  title: { absolute: 'App Review Monitoring & Feedback Management | ReviewQuest' },
  description: 'Track Chrome Web Store, Google Play and App Store reviews in one place. Turn customer feedback into actionable quests and build a better app. Start free.',
  alternates: { canonical: '/' },
};

const features = [
  { icon: '↗', title: 'Every store. One home.', text: 'Bring Chrome Web Store, Google Play, and App Store feedback into a single review feed. Less tab hopping, more perspective.', label: 'REVIEW AGGREGATION', className: styles.blue },
  { icon: '✳', title: 'Find the signal in the noise.', text: 'Explore sentiment and filter by rating, platform, or feedback category. See what’s working and what needs your attention.', label: 'FEEDBACK INSIGHTS', className: styles.peach },
  { icon: '⚑', title: 'Make feedback your next move.', text: 'Create quests from customer feedback, track your progress, and earn XP as you work toward a better product.', label: 'ACTIONABLE QUESTS', className: styles.green },
];
const faqs = [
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
    { '@type': 'Organization', '@id': 'https://reviewquest.app/#organization', name: 'ReviewQuest', url: 'https://reviewquest.app' },
    { '@type': 'WebSite', '@id': 'https://reviewquest.app/#website', name: 'ReviewQuest', url: 'https://reviewquest.app', publisher: { '@id': 'https://reviewquest.app/#organization' } },
    { '@type': 'SoftwareApplication', name: 'ReviewQuest', url: 'https://reviewquest.app', applicationCategory: 'DeveloperApplication', operatingSystem: 'Web', description: 'App review monitoring and feedback management for Chrome Web Store, Google Play, and the Apple App Store.', offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD', name: 'Free' } },
  ] };
  return <div className={styles.page}>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData).replace(/</g, '\\u003c') }} />
    <a href="#main-content" className="skip-link">Skip to main content</a>
    <header className={styles.header}><Link href="/" className={styles.brand} aria-label="ReviewQuest home"><Mark />ReviewQuest<span className={styles.brandDot}>.</span></Link><nav className={styles.nav} aria-label="Main navigation"><a href="#features">Features</a><a href="#how-it-works">How it works</a><a href="#pricing">Pricing</a></nav><div className={styles.navActions}><Link href="/login" className={styles.signin}>Log in</Link><Link href="/signup" className={styles.button}>Get started free <Arrow /></Link></div></header>
    <main id="main-content">
      <section className={styles.hero} aria-labelledby="hero-heading"><div className={styles.heroBadge}><span /> A little feedback. A better product.</div><h1 id="hero-heading">Your reviews.<br />Your next <span className={styles.serif}>big thing.</span><svg viewBox="0 0 180 20" aria-hidden="true"><path d="M4 13 Q80 -2 175 9 M30 18 Q90 9 152 15" /></svg></h1><p>All your app reviews, one clear picture.<br className={styles.desktopBreak} /> Turn everyday feedback into your next product breakthrough.</p><div className={styles.heroActions}><Link href="/signup" className={styles.button}>Start your quest — it’s free <Arrow /></Link><a href="#how-it-works" className={styles.textLink}>See how it works <span aria-hidden="true">↓</span></a></div><div className={styles.heroNotes}><span>✓ Free plan available</span><span>✓ Built for independent makers</span></div><ProductPreview /></section>
      <section className={styles.stores} aria-label="Supported app stores"><p>THREE STORES. ZERO TAB HOPPING.</p><div><span><span className={styles.chromeIcon} aria-hidden="true">◉</span> Chrome Web Store</span><span><span className={styles.playIcon} aria-hidden="true">▶</span> Google Play</span><span><span className={styles.appleIcon} aria-hidden="true">A</span> App Store</span></div></section>
      <section className={styles.features} id="features" aria-labelledby="features-heading"><div className={styles.sectionHeading}><span className={styles.eyebrow}>LESS MONITORING. MORE MOMENTUM.</span><h2 id="features-heading">Big ideas start with<br />a little <span className={styles.serif}>listening.</span></h2><p>Your users have something to say. Give their feedback<br className={styles.desktopBreak} /> a place to become something great.</p></div><div className={styles.featureGrid}>{features.map(feature => <article className={`${styles.feature} ${feature.className}`} key={feature.title}><span className={styles.featureIcon} aria-hidden="true">{feature.icon}</span><span className={styles.eyebrow}>{feature.label}</span><h3>{feature.title}</h3><p>{feature.text}</p></article>)}</div></section>
      <section className={styles.workflow} id="how-it-works" aria-labelledby="workflow-heading"><div><span className={styles.eyebrow}>A SMALL ROUTINE. A BIG DIFFERENCE.</span><h2 id="workflow-heading">From “someone said”<br />to <span className={styles.serif}>“just shipped.”</span></h2><p>A feedback loop that fits the way you build.<br />Made for solo developers and small, ambitious teams.</p><Link href="/signup" className={styles.textLink}>Make your first move <Arrow /></Link></div><ol className={styles.steps}><li><span>01</span><div><h3>Add your app</h3><p>Connect your store listing and give your reviews a home.</p></div></li><li><span>02</span><div><h3>Find your next opportunity</h3><p>Explore your review feed. Spot bugs, requests, and the little things users love.</p></div></li><li><span>03</span><div><h3>Turn it into a quest</h3><p>Track the work, earn XP, and keep the improvements coming.</p></div></li></ol></section>
      <section id="pricing" className={styles.pricing} aria-labelledby="pricing-heading"><div className={styles.sectionHeading}><span className={styles.eyebrow}>START SMALL. BUILD SOMETHING GREAT.</span><h2 id="pricing-heading">Room for your <span className={styles.serif}>next chapter.</span></h2><p>Start free. Upgrade when your feedback needs a little more space.</p></div><div className={styles.plans}><article className={styles.plan}><span className={styles.eyebrow}>THE FIRST CHAPTER</span><h3>Free</h3><p>For getting your feedback loop going.</p><div className={styles.price}>$0<span> / month</span></div><ul><li>Monitor {FREE_APP_LIMIT} app</li><li>View {FREE_REVIEW_LIMIT} reviews in your feed</li><li>Chrome, Google Play & App Store support</li><li>Your own review dashboard</li></ul><Link href="/signup" className={styles.outlineButton}>Get started free <Arrow /></Link></article><article className={`${styles.plan} ${styles.proPlan}`}><span className={styles.planBadge}>FOR YOUR GROWING PRODUCT</span><span className={styles.eyebrow}>KEEP THE MOMENTUM</span><h3>Pro</h3><p>More apps. More feedback. More possibility.</p><div className={styles.price}>$7<span> / month</span></div><ul><li>Monitor up to {PRO_APP_LIMIT} apps</li><li>Access your full review history</li><li>Feedback insights & filters</li><li>Quests to move your product forward</li></ul><Link href="/signup" className={styles.button}>Get started with Pro <Arrow /></Link><small>Create an account, then upgrade in your dashboard.</small></article></div></section>
      <section className={styles.faq} aria-labelledby="faq-heading"><div><span className={styles.eyebrow}>A FEW MORE THINGS</span><h2 id="faq-heading">Good <span className={styles.serif}>questions.</span><br />Clear answers.</h2></div><div>{faqs.map(faq => <details key={faq.question}><summary>{faq.question}<span aria-hidden="true">+</span></summary><p>{faq.answer}</p></details>)}</div></section>
      <section className={styles.finalCta}><span className={styles.eyebrow}>YOUR NEXT CHAPTER STARTS HERE</span><h2>Your users are talking.<br /><span className={styles.serif}>Build what comes next.</span></h2><Link href="/signup" className={styles.button}>Start your quest — it’s free <Arrow /></Link><p>A little listening can go a long way.</p><span className={styles.ctaStar} aria-hidden="true">✳</span></section>
    </main>
    <footer className={styles.footer}><div><Link href="/" className={styles.brand}><Mark />ReviewQuest<span className={styles.brandDot}>.</span></Link><p>Good feedback. Better products.</p></div><nav aria-label="Footer navigation"><a href="#features">Features</a><a href="#pricing">Pricing</a><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link></nav><small>© {new Date().getFullYear()} ReviewQuest</small></footer>
  </div>;
}
