import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import * as cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.use(helmet());
  const parseCookies =
    (cookieParser as unknown as { default?: () => unknown }).default ??
    (cookieParser as unknown as () => unknown);
  app.use(parseCookies());
  const expressApp = app.getHttpAdapter().getInstance();
  expressApp.set('trust proxy', 1);

  const extraOrigins = (process.env.FRONTEND_URL || 'http://localhost:3001')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  const isDev = process.env.NODE_ENV !== 'production';
  const allowOrigin = (origin: string | undefined) => {
    if (!origin) return true;
    if (extraOrigins.includes(origin)) return true;
    if (!isDev) return false;
    try {
      const { hostname } = new URL(origin);
      if (hostname === 'localhost' || hostname === '127.0.0.1') return true;
      if (/^10\./.test(hostname) || /^192\.168\./.test(hostname)) return true;
      if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(hostname)) return true;
      return false;
    } catch {
      return false;
    }
  };

  app.enableCors({
    origin: (origin, callback) => {
      callback(null, allowOrigin(origin));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );
  app.useGlobalFilters(new AllExceptionsFilter());
  await app.listen(process.env.PORT ?? 3000);
}
bootstrap();
