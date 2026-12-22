import { Module } from '@nestjs/common';

import { DatabaseModule } from '../database/database.module';
import { MeController } from './me.controller';

@Module({ imports: [DatabaseModule], controllers: [MeController] })
export class MeModule {}
