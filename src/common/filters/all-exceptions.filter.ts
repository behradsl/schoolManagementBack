import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Response } from 'express';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const req = host.switchToHttp().getRequest<{ method?: string; url?: string }>();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const payload = exception.getResponse();
      res.status(status).json(
        typeof payload === 'string' ? { statusCode: status, message: payload } : payload,
      );
      return;
    }

    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      this.logger.error(
        `${req.method} ${req.url} prisma ${exception.code}`,
        exception.message,
      );
      const conflict = exception.code === 'P2002';
      res.status(conflict ? HttpStatus.CONFLICT : HttpStatus.BAD_REQUEST).json({
        statusCode: conflict ? HttpStatus.CONFLICT : HttpStatus.BAD_REQUEST,
        message: conflict ? 'رکورد تکراری است' : 'درخواست نامعتبر است',
      });
      return;
    }

    this.logger.error(
      `${req.method} ${req.url}`,
      exception instanceof Error ? exception.stack : String(exception),
    );
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: 'خطای داخلی سرور',
    });
  }
}
