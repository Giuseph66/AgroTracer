import { Module } from '@nestjs/common';

import { GtaController } from './gta.controller';

@Module({ controllers: [GtaController] })
export class GtaModule {}
