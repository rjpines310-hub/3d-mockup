import type { GarmentCategory } from '@loomcad/shared-types';
import type { GarmentTemplate } from './types';
import { FABRICS } from '@loomcad/material-engine';
import { gradeMeasurements } from '@loomcad/measurement-engine';
import { GARMENT_FAMILY, patternFor } from '@loomcad/pattern-engine';

/** A template before its recommended fabric is attached (see FABRIC_FOR below). */
type Draft = Omit<GarmentTemplate, 'defaultFabricId' | 'defaultColorHex'>;

/** "Front Body Panel" → "front-body-panel". */
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const planned = (
  id: string,
  name: string,
  category: GarmentCategory,
  description: string,
  components: string[],
  schema: string | null = null,
  milestone = 4,
): Draft => ({
  id,
  name,
  category,
  status: 'planned',
  description,
  plannedMilestone: milestone,
  measurementSchemaId: schema,
  panels: components.map(slug),
  components,
  constructionNotes: [],
});

const bottoms = (id: string, name: string, description: string, panels: string[], components?: string[]): Draft => ({
  id,
  name,
  category: 'bottoms',
  status: 'available',
  description,
  measurementSchemaId: id,
  panels,
  components,
  constructionNotes: [
    'Join front and back rises, then the inseams in one pass.',
    'Close side seams with 4-thread overlock.',
    'Attach elastic waistband (and rib cuffs) quartered to the leg.',
  ],
});

/** A buildable variant of a parametric family: the family's pieces, its own measurement schema. */
const FAMILY_PANELS: Record<keyof typeof FAMILY_NOTES, string[]> = {
  tee: ['front', 'back', 'sleeve-left', 'sleeve-right'],
  crew: ['front', 'back', 'sleeve-left', 'sleeve-right', 'neckband', 'cuff-left', 'cuff-right', 'waistband'],
  legs: ['front-left', 'front-right', 'back-left', 'back-right', 'waistband'],
  // Collar / placket / zip / sleeveless tops: pieces come from the pattern (see GARMENT_TEMPLATES).
  styled: [],
};
const FAMILY_NOTES = {
  tee: ['Join shoulders with 4-thread overlock, tape back shoulder.', 'Attach 1x1 rib neckband, topstitch back neck.', 'Set sleeves flat, then close side seams in one pass.', 'Coverstitch sleeve and body hems.'],
  crew: ['Join shoulders, attach the rib neckband.', 'Set sleeves flat, close sides in one pass.', 'Attach rib cuffs and waistband with 4-thread overlock.'],
  legs: ['Join front and back rises, then the inseams in one pass.', 'Close side seams with 4-thread overlock.', 'Attach the waistband quartered to the body; coverstitch the leg hems.'],
  styled: ['Join shoulders, then attach the collar or neckband.', 'Sew the placket or zipper down the centre front.', 'Set sleeves flat (or bind armholes), close sides in one pass.', 'Hem, or attach cuffs and waistband.'],
};
const buildable =
  (family: keyof typeof FAMILY_PANELS) =>
  (id: string, name: string, category: GarmentCategory, description: string, components: string[]): Draft => ({
    id,
    name,
    category,
    status: 'available',
    description,
    measurementSchemaId: id,
    panels: FAMILY_PANELS[family],
    components,
    constructionNotes: FAMILY_NOTES[family],
  });
const tee = buildable('tee');
const crew = buildable('crew');
const legs = buildable('legs');
const styled = buildable('styled');

const TEE = ['Front Body Panel', 'Back Body Panel', 'Left Sleeve', 'Right Sleeve'];
const OPEN = ['Front Left Panel', 'Front Right Panel', 'Back Body Panel', 'Left Sleeve', 'Right Sleeve'];
const LEGS = ['Front Left Leg', 'Front Right Leg', 'Back Left Leg', 'Back Right Leg'];
const RIBS = ['Ribbed Cuffs', 'Ribbed Waistband'];

/**
 * Garment template registry. Every template owns its own panels, measurement schema and
 * (once implemented) its own geometry builder. No template reuses the T-shirt mesh.
 * `panels` of an available template must match its pattern pieces; `components` is the catalogue list.
 */
const DRAFTS: Draft[] = [
  // Tops
  {
    id: 'tshirt-classic',
    name: 'T-shirt',
    category: 'tops',
    status: 'available',
    description: 'Set-in short sleeve, 1x1 rib crew neck, coverstitched hems. Fully parametric pattern-driven geometry.',
    measurementSchemaId: 'tshirt-classic',
    panels: ['front', 'back', 'sleeve-left', 'sleeve-right'],
    components: [...TEE, 'Neck Collar'],
    constructionNotes: [
      'Join shoulders with 4-thread overlock, tape back shoulder.',
      'Attach 1x1 rib neckband, topstitch back neck.',
      'Set sleeves flat, then close side seams in one pass.',
      'Coverstitch sleeve and body hems at 2.5 cm.',
    ],
  },
  tee('tshirt-oversized', 'Oversized T-shirt', 'tops', 'Dropped shoulder, extra body ease and length.', [...TEE, 'Neck Collar']),
  tee('tshirt-boxy', 'Boxy fit T-shirt', 'tops', 'Wide, straight body with a shorter length.', [...TEE, 'Neck Collar']),
  tee('tshirt-cropped', 'Cropped T-shirt', 'tops', 'Standard tee cut above the waist.', [...TEE, 'Neck Collar']),
  tee('longsleeve', 'Long-sleeve shirt', 'tops', 'Set-in long sleeve with cuffs.', [...TEE, 'Neck Collar', 'Cuffs']),
  styled('polo-shirt', 'Polo shirt', 'tops', 'Placket front, knitted collar, side vents.', [...TEE, 'Polo Collar', 'Button Placket']),
  styled('tank-top', 'Tank top', 'tops', 'Sleeveless with bound neckline and armholes.', ['Front Body Panel', 'Back Body Panel', 'Left Shoulder Strap', 'Right Shoulder Strap', 'Neckline', 'Armholes']),
  tee('crop-top', 'Crop top', 'tops', 'Cropped fitted body.', [...TEE, 'Neckline', 'Bottom Hem']),
  styled('raglan-shirt', 'Raglan shirt', 'tops', 'Diagonal raglan seams from underarm to neck.', ['Front Body Panel', 'Back Body Panel', 'Left Raglan Sleeve', 'Right Raglan Sleeve', 'Neck Collar']),
  styled('henley', 'Henley shirt', 'tops', 'Collarless with a short button placket.', [...TEE, 'Neckline', 'Button Placket']),
  styled('button-up-shirt', 'Button-up shirt', 'tops', 'Woven shirt with collar, full placket and cuffs.', [...OPEN, 'Collar', 'Button Placket', 'Cuffs']),
  styled('flannel-shirt', 'Flannel shirt', 'tops', 'Brushed woven check shirt.', [...OPEN, 'Collar', 'Button Placket', 'Cuffs']),
  styled('dress-shirt', 'Dress shirt', 'tops', 'Yoke, collar stand, button placket, cuffs.', ['Front Left', 'Front Right', 'Back', 'Yoke', 'Collar', 'Stand', 'Sleeves', 'Cuffs']),
  styled('blouse', 'Blouse', 'tops', 'Darted woven bodice.', ['Front', 'Back', 'Sleeves']),
  crew('sweater', 'Sweater', 'tops', 'Knit pullover with rib trims.', [...TEE, 'Neck Collar', ...RIBS]),
  crew('turtleneck', 'Turtleneck', 'tops', 'Tall folded rib collar.', [...TEE, 'Turtleneck Collar', ...RIBS]),

  // Outerwear
  {
    id: 'hoodie-pullover',
    name: 'Hoodie',
    category: 'outerwear',
    status: 'available',
    description: 'Two-piece hood, kangaroo pocket, rib waistband and cuffs. Pattern-driven geometry.',
    measurementSchemaId: 'hoodie-pullover',
    panels: ['front', 'back', 'sleeve-left', 'sleeve-right', 'hood-left', 'hood-right', 'pocket', 'cuff-left', 'cuff-right', 'waistband'],
    components: [...TEE, 'Hood', 'Kangaroo Pocket', 'Drawstrings', ...RIBS],
    constructionNotes: [
      'Sew hood centre seam, then attach hood to the neckline.',
      'Topstitch pocket to the front before closing the sides.',
      'Join shoulders, set sleeves flat, close sides in one pass.',
      'Attach rib cuffs and waistband with 4-thread overlock.',
    ],
  },
  styled('hoodie-zip', 'Zip-up hoodie', 'outerwear', 'Full-zip front, split pockets, hood.', [...OPEN, 'Hood', 'Zipper', 'Pockets', 'Drawstrings', ...RIBS]),
  crew('sweatshirt', 'Sweatshirt', 'outerwear', 'Set-in sleeve, rib trims.', [...TEE, 'Neck Collar', ...RIBS]),
  crew('crewneck', 'Crewneck', 'outerwear', 'Fleece crew with rib collar and trims.', [...TEE, 'Crewneck Collar', ...RIBS]),
  styled('cardigan', 'Cardigan', 'outerwear', 'Open-front knit with buttons.', [...OPEN, 'Collar', 'Button Placket', 'Cuffs']),
  styled('bomber', 'Bomber jacket', 'outerwear', 'Rib collar, cuffs and hem, zip front.', [...OPEN, 'Ribbed Collar', 'Zipper', 'Pockets', ...RIBS]),
  styled('varsity', 'Varsity jacket', 'outerwear', 'Snap front, contrast sleeves.', [...OPEN, 'Ribbed Collar', 'Snap Buttons', 'Pockets', ...RIBS]),
  styled('denim-jacket', 'Denim jacket', 'outerwear', 'Trucker jacket with chest pockets.', [...OPEN, 'Collar', 'Chest Pockets', 'Button Placket', 'Cuffs']),
  styled('leather-jacket', 'Leather jacket', 'outerwear', 'Zip front, side pockets.', [...OPEN, 'Collar', 'Zipper', 'Side Pockets', 'Cuffs']),
  styled('windbreaker', 'Windbreaker', 'outerwear', 'Lightweight shell with hood.', [...OPEN, 'Hood', 'Zipper', 'Side Pockets', 'Elastic Cuffs']),
  styled('track-jacket', 'Track jacket', 'outerwear', 'Zip-front tricot jacket.', [...OPEN, 'Collar', 'Zipper', 'Pockets', 'Cuffs']),
  styled('puffer-jacket', 'Puffer jacket', 'outerwear', 'Insulated quilted shell.', [...OPEN, 'Collar', 'Zipper', 'Pockets', 'Quilted Panels']),
  styled('fleece-jacket', 'Fleece jacket', 'outerwear', 'Zip-front polar fleece.', [...OPEN, 'Collar', 'Zipper', 'Pockets', 'Cuffs']),
  styled('jacket', 'Jacket', 'outerwear', 'Zip front, lined.', ['Front Left', 'Front Right', 'Back', 'Sleeves', 'Collar']),
  styled('blazer', 'Blazer', 'outerwear', 'Tailored, notched lapel, two-piece sleeve.', ['Front', 'Side Panel', 'Back', 'Upper Sleeve', 'Under Sleeve', 'Collar']),
  styled('coat', 'Coat', 'outerwear', 'Long tailored coat.', ['Front', 'Back', 'Sleeves', 'Collar']),

  // Sportswear
  tee('jersey', 'Jersey', 'sportswear', 'Performance knit with side panels.', [...TEE, 'Collar', 'Side Panels']),
  styled('basketball-jersey', 'Basketball jersey', 'sportswear', 'Sleeveless mesh jersey.', ['Front Body Panel', 'Back Body Panel', 'Left Armhole', 'Right Armhole', 'Neck Collar', 'Side Panels']),
  tee('football-jersey', 'Football jersey', 'sportswear', 'Shoulder and side panel inserts.', [...TEE, 'Neck Collar', 'Shoulder Panels', 'Side Panels']),
  styled('baseball-jersey', 'Baseball jersey', 'sportswear', 'Button front jersey.', [...OPEN, 'Collar', 'Button Placket']),
  tee('compression', 'Compression shirt', 'sportswear', 'Negative ease, flatlock seams.', [...TEE, 'Neck Collar']),
  planned('tracksuit', 'Tracksuit', 'sportswear', 'Zip jacket and pant.', ['Jacket Front Panels', 'Jacket Back Panel', 'Jacket Sleeves', 'Pants Front Panels', 'Pants Back Panels', 'Waistband', 'Drawstring', 'Pockets']),
  legs('athletic-shorts', 'Athletic shorts', 'sportswear', 'Elastic waist training short.', ['Front Left Panel', 'Front Right Panel', 'Back Panel', 'Waistband', 'Drawstring', 'Side Panels']),
  legs('basketball-shorts', 'Basketball shorts', 'sportswear', 'Long mesh short.', ['Front Left Panel', 'Front Right Panel', 'Back Panel', 'Waistband', 'Drawstring', 'Side Panels']),
  legs('running-shorts', 'Running shorts', 'sportswear', 'Lined short with side slits.', ['Front Panel', 'Back Panel', 'Elastic Waistband', 'Drawstring', 'Inner Lining', 'Side Slits']),
  legs('compression-shorts', 'Compression shorts', 'sportswear', 'Tight fit with crotch panel.', ['Front Panel', 'Back Panel', 'Waistband', 'Crotch Panel']),
  legs('cycling-shorts', 'Cycling shorts', 'sportswear', 'Compression short with leg bands.', ['Front Panel', 'Back Panel', 'Waistband', 'Leg Bands', 'Crotch Panel']),
  legs('gym-shorts', 'Gym shorts', 'sportswear', 'Relaxed training short with pockets.', ['Front Left Panel', 'Front Right Panel', 'Back Panel', 'Waistband', 'Drawstring', 'Pockets']),
  styled('sports-bra', 'Sports bra', 'sportswear', 'Supportive knit with underband.', ['Front Panel', 'Back Panel', 'Left Strap', 'Right Strap', 'Underband']),
  styled('cycling-jersey', 'Cycling jersey', 'sportswear', 'Race fit with back pockets.', ['Front', 'Back', 'Sleeves', 'Pockets']),
  tee('gym-tee', 'Gym apparel', 'sportswear', 'Performance tee or tank.', ['Front', 'Back']),

  // Bottoms
  bottoms('joggers', 'Jogger pants', 'Tapered leg, rib cuffs, elastic waist.', ['front-left', 'front-right', 'back-left', 'back-right', 'waistband', 'cuff-left', 'cuff-right'], [...LEGS, 'Waistband', 'Drawstring', 'Pockets', 'Ankle Cuffs']),
  bottoms('sweatpants', 'Sweatpants', 'Relaxed straight fleece pant, elastic waist.', ['front-left', 'front-right', 'back-left', 'back-right', 'waistband'], [...LEGS, 'Waistband', 'Drawstring', 'Pockets', 'Bottom Hem']),
  bottoms('shorts', 'Jersey shorts', 'Elastic waist, above-knee leg.', ['front-left', 'front-right', 'back-left', 'back-right', 'waistband']),
  legs('cargo-pants', 'Cargo pants', 'bottoms', 'Utility pant with bellows cargo pockets.', [...LEGS, 'Waistband', 'Belt Loops', 'Front Pockets', 'Back Pockets', 'Cargo Pockets']),
  legs('jeans', 'Jeans', 'bottoms', 'Five-pocket denim, zip fly, flat-felled seams.', [...LEGS, 'Waistband', 'Belt Loops', 'Zipper Fly', 'Front Pockets', 'Back Pockets']),
  legs('chinos', 'Chinos', 'bottoms', 'Cotton twill trouser.', [...LEGS, 'Waistband', 'Belt Loops', 'Front Pockets', 'Back Pockets']),
  legs('trousers', 'Trousers', 'bottoms', 'Tailored, darted back.', ['Front Leg', 'Back Leg', 'Waistband']),
  legs('leggings', 'Leggings', 'bottoms', 'Compression knit with crotch panel.', [...LEGS, 'Waistband', 'Crotch Panel']),
  planned('skirt', 'Skirt', 'bottoms', 'A-line or pencil.', ['Front Panel', 'Back Panel', 'Waistband', 'Side Panels']),

  // Full body
  styled('dress', 'Dress', 'full-body', 'Bodice and skirt.', ['Front Bodice', 'Back Bodice', 'Left Sleeve', 'Right Sleeve', 'Skirt Panel', 'Neckline']),
  styled('gown', 'Gown', 'full-body', 'Floor-length.', ['Bodice', 'Skirt Panels']),
  planned('jumpsuit', 'Jumpsuit', 'full-body', 'Bodice joined to trouser.', ['Bodice', 'Legs']),
  planned('romper', 'Romper', 'full-body', 'Bodice joined to short.', ['Bodice', 'Legs']),
  planned('overalls', 'Overalls', 'full-body', 'Bib, straps, trouser.', ['Bib', 'Straps', 'Legs']),

  // Uniforms
  styled('uniform', 'Uniform', 'uniforms', 'Collared uniform shirt with pockets.', [...TEE, 'Collar', 'Pockets', 'Cuffs']),
  styled('workwear', 'Workwear', 'uniforms', 'Durable work shirt with pockets.', [...TEE, 'Collar', 'Pockets', 'Cuffs']),
  planned('scrubs', 'Scrub suit', 'uniforms', 'V-neck top and pant.', ['Top Front Panel', 'Top Back Panel', 'Left Sleeve', 'Right Sleeve', 'V-Neck Collar', 'Pants Front Panels', 'Pants Back Panels', 'Waistband', 'Pockets']),
  styled('school-uniform', 'School uniform', 'uniforms', 'Shirt, skirt and trouser set.', ['Set']),
  styled('corporate-uniform', 'Corporate uniform', 'uniforms', 'Branded shirt set.', ['Set']),
  styled('chef', 'Chef uniform', 'uniforms', 'Double-breasted chef coat.', ['Front Left', 'Front Right', 'Back', 'Sleeves']),
  planned('apron', 'Apron', 'uniforms', 'Bib apron with pocket.', ['Front Panel', 'Neck Strap', 'Waist Straps', 'Pocket']),

  // Accessories
  planned('cap', 'Baseball cap', 'accessories', 'Structured cap with curved brim.', ['Front Panel', 'Back Panel', 'Left Panel', 'Right Panel', 'Top Button', 'Brim']),
  planned('snapback', 'Snapback cap', 'accessories', 'Flat brim with snap closure.', ['Front Panel', 'Back Panel', 'Left Panel', 'Right Panel', 'Top Button', 'Flat Brim', 'Snap Closure']),
  planned('hat', 'Bucket hat', 'accessories', 'Soft crown with sloped brim.', ['Top Panel', 'Side Panel', 'Brim']),
  planned('beanie', 'Beanie', 'accessories', 'Rib knit with folded cuff.', ['Main Body', 'Folded Cuff', 'Top Panel']),
  planned('bag', 'Tote bag', 'accessories', 'Boxed tote with handles.', ['Front Panel', 'Back Panel', 'Left Side Panel', 'Right Side Panel', 'Bottom Panel', 'Handles']),
  planned('backpack', 'Backpack', 'accessories', 'Panelled pack with straps.', ['Front Panel', 'Back Panel', 'Left Side Panel', 'Right Side Panel', 'Bottom Panel', 'Shoulder Straps', 'Top Handle']),
  planned('drawstring-bag', 'Drawstring bag', 'accessories', 'Cinch sack.', ['Front Panel', 'Back Panel', 'Side Panels', 'Drawstrings']),
  planned('socks', 'Socks', 'accessories', 'Circular knit crew sock.', ['Cuff', 'Upper Leg', 'Ankle', 'Heel', 'Foot', 'Toe', 'Sole']),
  planned('scarf', 'Scarf', 'accessories', 'Rectangular knit or woven.', ['Body']),
  planned('gloves', 'Gloves', 'accessories', 'Five-finger knit glove.', ['Palm', 'Back', 'Fourchettes']),
];

/**
 * Recommended fabric per garment (what the trade would cut it from), optionally with a starting colour
 * when the garment is usually not the fabric's natural colour.
 */
const FABRIC_FOR: Record<string, string | [fabricId: string, colorHex: string]> = {
  // Tops
  'tshirt-classic': 'cotton-jersey',
  'tshirt-oversized': 'cotton',
  'tshirt-boxy': 'cotton',
  'tshirt-cropped': 'cotton-jersey',
  longsleeve: 'cotton-jersey',
  'polo-shirt': 'pique',
  'tank-top': 'rib-knit',
  'crop-top': 'rib-knit',
  'raglan-shirt': 'cotton-jersey',
  henley: 'cotton-jersey',
  'button-up-shirt': 'poplin',
  'flannel-shirt': 'flannel',
  'dress-shirt': 'poplin',
  blouse: 'silk',
  sweater: 'knit',
  turtleneck: 'knit',
  // Outerwear
  'hoodie-pullover': 'fleece',
  'hoodie-zip': 'fleece',
  sweatshirt: 'french-terry',
  crewneck: 'fleece',
  cardigan: 'knit',
  bomber: ['nylon', '#3d4a3a'],
  varsity: 'wool',
  'denim-jacket': 'denim',
  'leather-jacket': 'leather',
  windbreaker: 'nylon',
  'track-jacket': ['polyester', '#24262b'],
  'puffer-jacket': ['nylon', '#26282c'],
  'fleece-jacket': 'fleece',
  jacket: 'nylon',
  blazer: 'wool',
  coat: 'wool',
  // Sportswear
  jersey: 'polyester',
  'basketball-jersey': 'mesh',
  'football-jersey': 'mesh',
  'baseball-jersey': 'polyester',
  compression: 'spandex',
  tracksuit: ['polyester', '#24262b'],
  'athletic-shorts': ['polyester', '#2a2c31'],
  'basketball-shorts': 'mesh',
  'running-shorts': ['nylon', '#2a2c31'],
  'compression-shorts': 'spandex',
  'cycling-shorts': 'spandex',
  'gym-shorts': ['polyester', '#2a2c31'],
  'sports-bra': 'spandex',
  'cycling-jersey': 'polyester',
  'gym-tee': 'polyester',
  // Bottoms
  joggers: 'fleece',
  sweatpants: 'fleece',
  shorts: 'cotton-jersey',
  'cargo-pants': ['chino-twill', '#5b5e45'],
  jeans: 'denim',
  chinos: 'chino-twill',
  trousers: 'wool',
  leggings: 'spandex',
  skirt: 'chino-twill',
  // Full body
  dress: 'linen',
  gown: 'satin',
  jumpsuit: 'linen',
  romper: 'linen',
  overalls: 'denim',
  // Uniforms
  uniform: 'poplin',
  workwear: ['canvas', '#3b4654'],
  scrubs: ['polyester', '#4f7f86'],
  'school-uniform': 'poplin',
  'corporate-uniform': 'poplin',
  chef: ['poplin', '#f7f7f4'],
  apron: 'canvas',
  // Accessories
  cap: 'chino-twill',
  snapback: ['wool', '#23262c'],
  hat: 'chino-twill',
  beanie: 'knit',
  bag: 'canvas',
  backpack: ['nylon', '#26282c'],
  'drawstring-bag': 'polyester',
  socks: 'rib-knit',
  scarf: 'knit',
  gloves: 'knit',
};

export const GARMENT_TEMPLATES: GarmentTemplate[] = DRAFTS.map((t) => {
  const f = FABRIC_FOR[t.id] ?? 'cotton-jersey';
  const [defaultFabricId, defaultColorHex] = typeof f === 'string' ? [f, undefined] : f;
  if (!FABRICS.some((x) => x.id === defaultFabricId)) throw new Error(`Template ${t.id}: unknown fabric ${defaultFabricId}`);
  // A buildable template lists exactly the pieces its pattern cuts (Size M).
  const panels = t.status === 'available' && t.id in GARMENT_FAMILY ? patternFor(t.id, gradeMeasurements(t.id, 'unisex', 'M')).pieces.map((p) => p.id) : t.panels;
  return { ...t, panels, defaultFabricId, ...(defaultColorHex ? { defaultColorHex } : {}) };
});

/** The colour a new design of this template starts in: its own, else the recommended fabric's. */
export function templateStartColor(t: GarmentTemplate): string {
  return (t.defaultColorHex ?? FABRICS.find((f) => f.id === t.defaultFabricId)?.defaultColor ?? '#f2f2f0').toLowerCase();
}

export function getTemplate(id: string): GarmentTemplate | undefined {
  return GARMENT_TEMPLATES.find((t) => t.id === id);
}
