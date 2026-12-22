import { Controller, Get, Param, Query, Req } from '@nestjs/common';

import { ApiKeyReadable } from '../auth/api-key';
import { AuthPrincipal } from '../auth/auth.types';
import { FARM_STAFF, requireRole } from '../auth/require-role';
import { EventsService } from '../events/events.service';

type Scoped = { user: AuthPrincipal };

/**
 * Fachada de consulta (Doc 9 §4.3): não existe CRUD de animal — o cadastro
 * nasce de REGISTER_ANIMAL e o estado é projeção dos eventos aceitos.
 */
/** Transportador e consulta pública não veem o rebanho (Doc 7 §3). */
@Controller()
export class AnimalsController {
  constructor(private readonly events: EventsService) {}

  @Get('animals')
  @ApiKeyReadable()
  async list(
    @Query('propertyId') propertyId: string | undefined,
    @Req() request: { user?: AuthPrincipal },
  ) {
    requireRole(request.user!, FARM_STAFF);
    return {
      data: await this.events.animals(request.user?.propertyId ?? propertyId ?? ''),
    };
  }

  @Get('animals/:id/timeline')
  @ApiKeyReadable()
  async timeline(@Param('id') id: string, @Req() request: Scoped) {
    return { data: await this.events.timeline(id, request.user) };
  }

  @Get('animals/:id/identifiers')
  async identifiers(@Param('id') id: string, @Req() request: Scoped) {
    return { data: await this.events.identifiers(id, request.user) };
  }

  @Get('animals/:id/relations')
  async relations(@Param('id') id: string, @Req() request: Scoped) {
    return { data: await this.events.relations(id, request.user) };
  }

  /** Curva de peso, inclusive as pesagens corrigidas (`valid: false`). */
  @Get('animals/:id/weights')
  @ApiKeyReadable()
  async weights(@Param('id') id: string, @Req() request: Scoped) {
    return { data: await this.events.weights(id, request.user) };
  }
}
