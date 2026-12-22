import { Module } from '@nestjs/common';

import { EventsController } from './events.controller';
import { EventsRepository } from './events.repository';
import { EventsService } from './events.service';
import { OperationsRepository } from './operations.repository';
import { WebEventsController } from './web-events.controller';

@Module({
  controllers: [EventsController, WebEventsController],
  providers: [EventsService, EventsRepository, OperationsRepository],
  exports: [EventsService],
})
export class EventsModule {}
