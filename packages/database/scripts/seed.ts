/**
 * Seeds system reference data from the engines (single source of truth):
 * garment categories/templates, measurement definitions, size charts, grading rules,
 * print zones, fabrics and permissions.
 */
import { prisma } from '../src/index';
import { GARMENT_TEMPLATES, buildGarment, hasBuilder } from '@loomcad/garment-engine';
import { FABRICS } from '@loomcad/material-engine';
import { MEASUREMENT_SCHEMAS, buildSizeChart, gradeMeasurements } from '@loomcad/measurement-engine';
import { ROLE_PERMISSIONS } from '@loomcad/shared-types';
import { DEFAULT_PLANS, PLAN_IDS, featureRows } from '@loomcad/subscription-engine';
import bcrypt from 'bcryptjs';

const CATEGORIES = [
  ['tops', 'Tops'],
  ['outerwear', 'Outerwear'],
  ['bottoms', 'Bottoms'],
  ['full-body', 'Full-body'],
  ['sportswear', 'Sportswear'],
  ['uniforms', 'Uniforms'],
  ['accessories', 'Accessories'],
] as const;

async function main() {
  for (const [i, [id, name]] of CATEGORIES.entries()) {
    await prisma.garmentCategory.upsert({ where: { id }, update: { name, sortOrder: i }, create: { id, name, sortOrder: i } });
  }

  for (const t of GARMENT_TEMPLATES) {
    const zones = hasBuilder(t.id) && t.measurementSchemaId ? buildGarment(t.id, gradeMeasurements(t.measurementSchemaId, 'unisex', 'M')).zones : [];
    const config = { panels: t.panels, components: t.components ?? null, defaultFabricId: t.defaultFabricId, constructionNotes: t.constructionNotes, measurementSchemaId: t.measurementSchemaId, plannedMilestone: t.plannedMilestone ?? null };
    await prisma.garmentTemplate.upsert({
      where: { id: t.id },
      update: { name: t.name, description: t.description, status: t.status, categoryId: t.category, config },
      create: { id: t.id, name: t.name, description: t.description, status: t.status, categoryId: t.category, config },
    });
    for (const z of zones) {
      await prisma.printZone.upsert({
        where: { templateId_key: { templateId: t.id, key: z.id } },
        update: { name: z.name, panelId: z.panelId, bounds: z.bounds as object },
        create: { templateId: t.id, key: z.id, name: z.name, panelId: z.panelId, bounds: z.bounds as object },
      });
    }
  }

  for (const schema of Object.values(MEASUREMENT_SCHEMAS)) {
    const templateIds = GARMENT_TEMPLATES.filter((t) => t.measurementSchemaId === schema.garmentTemplateId).map((t) => t.id);
    for (const templateId of templateIds) {
      for (const d of schema.definitions) {
        const data = { label: d.label, description: d.description, kind: d.kind, group: d.group, minCm: d.min, maxCm: d.max };
        await prisma.measurementDefinition.upsert({ where: { templateId_key: { templateId, key: d.key } }, update: data, create: { templateId, key: d.key, ...data } });
        const rule = { baseSize: schema.baseSize, stepCm: d.gradeStep, breakSize: schema.gradeBreakSize, breakStepCm: d.gradeStep * (schema.gradeBreakMultiplier[d.key] ?? 1) };
        await prisma.sizeGradingRule.upsert({ where: { templateId_measurementKey: { templateId, measurementKey: d.key } }, update: rule, create: { templateId, measurementKey: d.key, ...rule } });
      }
      for (const fit of ['mens', 'womens', 'unisex'] as const) {
        const values = buildSizeChart(schema.garmentTemplateId, fit);
        await prisma.sizeChart.upsert({
          where: { templateId_fit_name: { templateId, fit, name: 'Standard' } },
          update: { values },
          create: { templateId, fit, name: 'Standard', values },
        });
      }
    }
  }

  for (const f of FABRICS) {
    await prisma.fabric.upsert({
      where: { id: f.id },
      update: { name: f.name, composition: f.composition, description: f.description, defaultColor: f.defaultColor },
      create: { id: f.id, name: f.name, composition: f.composition, description: f.description, defaultColor: f.defaultColor },
    });
    const props = { visual: f.visual as object, ...f.physical };
    await prisma.fabricProperties.upsert({ where: { fabricId: f.id }, update: props, create: { fabricId: f.id, ...props } });
  }

  const allPermissions = new Set(Object.values(ROLE_PERMISSIONS).flat());
  for (const key of allPermissions) {
    await prisma.permission.upsert({ where: { key }, update: {}, create: { key, description: key } });
  }

  // Subscription plans (admin-editable afterwards: existing rows keep their price and limits).
  for (const [i, id] of PLAN_IDS.entries()) {
    const d = DEFAULT_PLANS[id];
    await prisma.subscriptionPlan.upsert({
      where: { id },
      update: {},
      create: { id, name: d.name, description: d.description, priceCents: d.priceCents, currency: d.currency, interval: d.interval, limits: d.limits as object, sortOrder: i },
    });
    if ((await prisma.planFeature.count({ where: { planId: id } })) === 0) {
      await prisma.planFeature.createMany({ data: featureRows(d.limits).map((f, j) => ({ planId: id, key: f.key, label: f.label, value: f.value, sortOrder: j })) });
    }
  }

  // Every workspace has a subscription row (Free unless paid).
  const orphans = await prisma.organization.findMany({ where: { subscription: null }, select: { id: true } });
  for (const o of orphans) await prisma.subscription.create({ data: { organizationId: o.id, planId: 'free', status: 'ACTIVE' } });
  // Existing accounts from before email verification and onboarding existed are treated as verified/onboarded.
  await prisma.user.updateMany({ where: { emailVerifiedAt: null, createdAt: { lt: new Date('2026-11-26T00:00:00Z') } }, data: { emailVerifiedAt: new Date() } });
  await prisma.user.updateMany({ where: { onboardedAt: null, createdAt: { lt: new Date('2026-11-26T00:00:00Z') } }, data: { onboardedAt: new Date() } });

  // Development platform administrator. In production set ADMIN_EMAIL + ADMIN_PASSWORD explicitly.
  const isProd = process.env.NODE_ENV === 'production';
  const adminEmail = (process.env.ADMIN_EMAIL ?? (isProd ? '' : 'admin@dropmesh.local')).toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD ?? (isProd ? '' : 'DropMesh-admin-2026');
  if (adminEmail && adminPassword) {
    const existing = await prisma.user.findUnique({ where: { email: adminEmail } });
    if (!existing) {
      const u = await prisma.user.create({ data: { email: adminEmail, name: 'Platform Admin', passwordHash: await bcrypt.hash(adminPassword, 11), platformRole: 'ADMIN', emailVerifiedAt: new Date(), onboardedAt: new Date(), profile: { create: {} } } });
      const org = await prisma.organization.create({ data: { name: 'DropMesh Staff', slug: `dropmesh-staff-${u.id.slice(0, 6)}` } });
      await prisma.organizationMembership.create({ data: { userId: u.id, organizationId: org.id, role: 'OWNER' } });
      await prisma.subscription.create({ data: { organizationId: org.id, planId: 'free' } });
      console.log(`[seed] created admin ${adminEmail}${process.env.ADMIN_PASSWORD ? '' : ` (password: ${adminPassword})`}`);
    } else if (existing.platformRole !== 'ADMIN') {
      await prisma.user.update({ where: { id: existing.id }, data: { platformRole: 'ADMIN' } });
      console.log(`[seed] promoted ${adminEmail} to ADMIN`);
    }
  }

  const counts = await Promise.all([prisma.garmentTemplate.count(), prisma.fabric.count(), prisma.measurementDefinition.count(), prisma.sizeChart.count(), prisma.printZone.count()]);
  console.log(`[seed] templates=${counts[0]} fabrics=${counts[1]} measurementDefs=${counts[2]} sizeCharts=${counts[3]} printZones=${counts[4]}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
