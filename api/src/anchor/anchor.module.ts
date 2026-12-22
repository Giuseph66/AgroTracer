import { Module } from '@nestjs/common';

import { EventsModule } from '../events/events.module';
import { AnchorController } from './anchor.controller';
import { AnchorWorker } from './anchor.worker';
import { FabricGateway } from './fabric.gateway';
import { SubjectsController } from './subjects.controller';

@Module({
  imports: [EventsModule],
  controllers: [AnchorController, SubjectsController],
  providers: [FabricGateway, AnchorWorker],
  exports: [AnchorWorker],
})
export class AnchorModule {}
