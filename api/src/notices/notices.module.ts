import { Module } from '@nestjs/common';

import { DatabaseModule } from '../database/database.module';
import { NoticesController } from './notices.controller';

@Module({ imports: [DatabaseModule], controllers: [NoticesController] })
export class NoticesModule {}
