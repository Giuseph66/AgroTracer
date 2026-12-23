import { Module } from '@nestjs/common';

import { DatabaseModule } from '../database/database.module';
import { AlertsController } from './alerts.controller';
import { AlertsService } from './alerts.service';

@Module({ imports: [DatabaseModule], controllers: [AlertsController], providers: [AlertsService] })
export class AlertsModule {}
