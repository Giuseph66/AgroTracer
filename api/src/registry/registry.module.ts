import { PartnerHistoryController } from './partner-history.controller';
import { Module } from '@nestjs/common';

import { RegistryController } from './registry.controller';

@Module({ controllers: [RegistryController, PartnerHistoryController] })
export class RegistryModule {}
