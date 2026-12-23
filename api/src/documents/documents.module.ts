import { ArgumentsHost, Catch, HttpException, Module, PayloadTooLargeException } from '@nestjs/common';
import { APP_FILTER, BaseExceptionFilter } from '@nestjs/core';

import { DocumentsController } from './documents.controller';
import { InvoicesController } from './invoices.controller';

/**
 * Arquivo grande demais é recusado pelo leitor do corpo, antes do controller,
 * e sairia em inglês. Só troca essa mensagem; todo o resto segue igual.
 */
@Catch()
class TooLargeFilter extends BaseExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const url: string = host.switchToHttp().getRequest().url ?? '';
    // O Nest já entrega o erro do leitor como HttpException.
    const tooLarge = exception instanceof HttpException && exception.getStatus() === 413
      && url.startsWith('/v1/documents');
    super.catch(tooLarge
      ? new PayloadTooLargeException('o arquivo passa de 8 MB; tire a foto em tamanho menor')
      : exception, host);
  }
}

@Module({
  controllers: [DocumentsController, InvoicesController],
  providers: [{ provide: APP_FILTER, useClass: TooLargeFilter }],
})
export class DocumentsModule {}
