import { Module } from '@nestjs/common';

import { DraftsController } from './drafts.controller';
import { FolderController } from './folder.controller';
import { ShipmentsController } from './shipments.controller';
import { ShipmentsService } from './shipments.service';

@Module({
  controllers: [DraftsController, FolderController, ShipmentsController],
  providers: [ShipmentsService],
  exports: [ShipmentsService],
})
export class ShipmentsModule {}
