import { Module } from '@nestjs/common';

import { DatabaseModule } from '../database/database.module';
import { TroughController } from './trough.controller';

@Module({ imports: [DatabaseModule], controllers: [TroughController] })
export class TroughModule {}
