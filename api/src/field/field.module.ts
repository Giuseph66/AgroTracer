import { Module } from '@nestjs/common';

import { DatabaseModule } from '../database/database.module';
import { FieldController } from './field.controller';

@Module({ imports: [DatabaseModule], controllers: [FieldController] })
export class FieldModule {}
