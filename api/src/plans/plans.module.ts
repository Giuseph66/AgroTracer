import { Module } from '@nestjs/common';

import { DatabaseModule } from '../database/database.module';
import { ClientPlanController } from './client.controller';

@Module({ imports: [DatabaseModule], controllers: [ClientPlanController] })
export class PlansModule {}
