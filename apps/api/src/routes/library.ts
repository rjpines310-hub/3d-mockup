import { Router } from 'express';
import { GARMENT_TEMPLATES } from '@loomcad/garment-engine';
import { FABRICS } from '@loomcad/material-engine';
import { MEASUREMENT_SCHEMAS, buildSizeChart } from '@loomcad/measurement-engine';
import { z } from 'zod';
import { HttpError, parse } from '../lib/http';

/** Public reference data served straight from the engines (also seeded into Postgres). */
export const libraryRouter = Router();

libraryRouter.get('/garment-templates', (_req, res) => {
  res.json(GARMENT_TEMPLATES);
});

libraryRouter.get('/fabrics', (_req, res) => {
  res.json(FABRICS);
});

libraryRouter.get('/measurement-schemas/:id/size-chart', (req, res) => {
  const id = parse(z.string().max(64), req.params.id);
  const { fit } = parse(z.object({ fit: z.enum(['mens', 'womens', 'unisex']).default('unisex') }), req.query);
  const schema = MEASUREMENT_SCHEMAS[id];
  if (!schema) throw new HttpError(404, 'Unknown measurement schema', 'not_found');
  res.json({ definitions: schema.definitions, chart: buildSizeChart(id, fit) });
});
