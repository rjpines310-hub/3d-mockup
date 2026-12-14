import { prisma, type Prisma } from '@loomcad/database';

/**
 * Platform configuration and CMS content stored in SystemSetting (key → JSON).
 * Every key has a typed default here, so a fresh database works without seeding.
 */
export interface FaqItem {
  q: string;
  a: string;
}
export interface Testimonial {
  quote: string;
  name: string;
  role: string;
  /** Sample testimonials stay labelled until real customer quotes replace them. */
  sample: boolean;
}
export interface FeatureBlock {
  title: string;
  body: string;
  bullets: string[];
}

export interface SettingsShape {
  'branding.name': string;
  'branding.tagline': string;
  'branding.supportEmail': string;
  'billing.provider': 'sandbox' | 'paddle' | 'paymongo';
  'billing.graceDays': number;
  'billing.renewalNoticeDays': number;
  'uploads.allowedTypes': string[];
  'uploads.maxBytes': number;
  'platform.maintenance': { enabled: boolean; message: string };
  'platform.registrationOpen': boolean;
  'retention.deletedProjectDays': number;
  'content.hero': { headline: string; description: string; primaryCta: string; secondaryCta: string };
  'content.features': FeatureBlock[];
  'content.faq': FaqItem[];
  'content.testimonials': Testimonial[];
  'content.pricing': { headline: string; subhead: string; terms: string };
  'content.support': { email: string; hours: string; responseTime: string };
}

export type SettingKey = keyof SettingsShape;

export const SETTING_DEFAULTS: SettingsShape = {
  'branding.name': 'DropMesh',
  'branding.tagline': 'Design Beyond the Fabric.',
  'branding.supportEmail': 'support@dropmesh.local',
  'billing.provider': 'sandbox',
  'billing.graceDays': 7,
  'billing.renewalNoticeDays': 3,
  'uploads.allowedTypes': ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml', 'model/gltf-binary'],
  'uploads.maxBytes': 25 * 1024 * 1024,
  'platform.maintenance': { enabled: false, message: 'DropMesh is undergoing scheduled maintenance. We will be back shortly.' },
  'platform.registrationOpen': true,
  'retention.deletedProjectDays': 30,
  'content.hero': {
    headline: 'Where Design Meets Dimension.',
    description:
      'Design, customize, and visualize garments in 3D. From digital patterns and fabric selection to realistic apparel previews, bring your clothing ideas to life in one powerful workspace.',
    primaryCta: 'Start Creating',
    secondaryCta: 'Explore Features',
  },
  'content.features': [
    { title: '3D Garment Design', body: 'A real-time 3D view built from the actual pattern pieces.', bullets: ['Rotate, zoom and inspect from any angle', 'Change colours per piece, inside and out', 'Swap fabrics and see the material change', 'Every edit previews instantly'] },
    { title: 'Artwork and Print Design', body: 'Place artwork directly on the fabric, not on a floating plane.', bullets: ['Upload PNG, JPG, SVG and WebP', 'Move, resize, rotate, duplicate and layer', 'Prints stay on the fabric as you orbit', 'All-over prints across every panel'] },
    { title: '2D Pattern Development', body: 'The 3D garment and its flat pattern stay in sync.', bullets: ['Front, back, sleeves, hood, cuffs and more', 'Seam allowances, notches and grainlines', 'Artwork placement shown on each panel', 'Seam-length checks between pieces'] },
    { title: 'Measurements and Fit', body: 'Graded size charts and garment measurements that reshape the pattern.', bullets: ['XS to 5XL in men’s, women’s and unisex', 'Centimetres and inches', 'Custom sizes and grading', 'Body-to-garment fit evaluation'] },
    { title: 'Fabric and Materials', body: 'Fifteen fabrics with separate visual and physical properties.', bullets: ['Cotton, jersey, fleece, denim, silk and more', 'GSM, stretch, stiffness and drape', 'Roughness, sheen and transparency', 'Physical properties drive the cloth motion'] },
    { title: 'Technical Development', body: 'Production documents generated from the same source of truth.', bullets: ['Technical pack PDF', 'Measurement sheets and size charts', 'Bill of materials and colourways', 'SVG and DXF pattern export'] },
  ],
  'content.faq': [
    { q: 'Is the Free plan really free?', a: 'Yes. The Free plan costs $0, never expires and needs no payment details. You can upgrade whenever you need more.' },
    { q: 'What does Premium cost?', a: 'Premium is $4.99 USD per month, billed monthly. Cancel any time from the Billing page; you keep Premium until the end of the period you paid for.' },
    { q: 'What happens to my projects if I cancel?', a: 'Nothing is deleted. Your projects and assets stay in your workspace. Premium-only actions, such as tech pack exports or creating more than three active projects, are paused until you upgrade again.' },
    { q: 'Which garments can I design?', a: 'T-shirts, hoodies, shorts, joggers and sweatpants are fully parametric today. Each has its own pattern, measurements and 3D geometry. More categories are being added; they appear in the library as Coming soon.' },
    { q: 'Is the cloth simulation physically accurate?', a: 'DropMesh shows a realistic drape and subtle fabric motion driven by each fabric’s physical properties. It is a design visualisation, not an engineering-grade cloth simulator; always approve a physical sample before production.' },
    { q: 'Can I export files for my manufacturer?', a: 'Premium includes technical pack PDFs (measurements, size chart, bill of materials, artwork placement and construction notes) and SVG/DXF pattern files.' },
    { q: 'Which file types can I upload?', a: 'PNG, JPG, SVG and WebP artwork, plus GLB 3D models for reference.' },
  ],
  'content.testimonials': [
    { quote: 'I went from a sketch to a sample-ready tech pack in an afternoon.', name: 'Sample testimonial', role: 'Independent streetwear label', sample: true },
    { quote: 'Seeing the print on the actual sleeve seam saved us a sampling round.', name: 'Sample testimonial', role: 'Small apparel brand', sample: true },
    { quote: 'Our clients approve mockups faster because they can rotate them.', name: 'Sample testimonial', role: 'Print and production studio', sample: true },
  ],
  'content.pricing': {
    headline: 'Start Designing for Free. Unlock More with Premium.',
    subhead: 'Explore 3D apparel design at no cost. Upgrade to DropMesh Premium for advanced tools, expanded creative freedom, and professional exports.',
    terms: 'Premium renews monthly until cancelled. Cancel any time from Billing; access continues until the end of the paid period, then your workspace returns to Free. Your projects are never deleted. Prices in USD; taxes may apply.',
  },
  'content.support': { email: 'support@dropmesh.local', hours: 'Monday–Friday, 9:00–18:00 (UTC+8)', responseTime: 'Within one business day' },
};

/** Keys anyone may read (public site). Everything else is admin-only. */
export const PUBLIC_KEYS: SettingKey[] = ['branding.name', 'branding.tagline', 'branding.supportEmail', 'content.hero', 'content.features', 'content.faq', 'content.testimonials', 'content.pricing', 'content.support', 'platform.registrationOpen'];

let cache: { at: number; values: Partial<SettingsShape> } | null = null;
const TTL = 15_000;

async function load(): Promise<Partial<SettingsShape>> {
  if (cache && Date.now() - cache.at < TTL) return cache.values;
  const rows = await prisma.systemSetting.findMany();
  const values: Partial<SettingsShape> = {};
  for (const r of rows) if (r.key in SETTING_DEFAULTS) (values as Record<string, unknown>)[r.key] = r.value;
  cache = { at: Date.now(), values };
  return values;
}

export async function getSetting<K extends SettingKey>(key: K): Promise<SettingsShape[K]> {
  const v = (await load())[key];
  return (v ?? SETTING_DEFAULTS[key]) as SettingsShape[K];
}

export async function getSettings<K extends SettingKey>(keys: readonly K[]): Promise<Pick<SettingsShape, K>> {
  const all = await load();
  const out = {} as Pick<SettingsShape, K>;
  for (const k of keys) (out as Record<string, unknown>)[k] = all[k] ?? SETTING_DEFAULTS[k];
  return out;
}

export async function setSetting<K extends SettingKey>(key: K, value: SettingsShape[K], userId: string | null) {
  await prisma.systemSetting.upsert({
    where: { key },
    create: { key, value: value as unknown as Prisma.InputJsonValue, updatedById: userId },
    update: { value: value as unknown as Prisma.InputJsonValue, updatedById: userId },
  });
  cache = null;
}

export function invalidateSettings() {
  cache = null;
}
