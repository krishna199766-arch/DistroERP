import 'dotenv/config';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // Imports and branch sync (module 32: documents with stock and outstanding snapshots) send large bodies.
  app.useBodyParser('json', { limit: '20mb' });
  app.setGlobalPrefix('api');
  app.enableCors({ origin: (process.env.WEB_ORIGIN ?? 'http://localhost:5173').split(',') });
  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
  console.log(`DistroERP API listening on http://localhost:${port}/api`);
}
bootstrap();
