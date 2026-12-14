import { createApp } from './app';
import { config } from './config';
import { startJobRunner } from './workers/jobRunner';

const app = createApp();
app.listen(config.port, '127.0.0.1', () => {
  console.log(`[api] DropMesh API listening on http://localhost:${config.port}`);
  startJobRunner();
});
