import { Module } from '@nestjs/common';

import { AuditController } from './audit.controller';
import { ManagementController } from './management.controller';

@Module({ controllers: [ManagementController, AuditController] })
export class ManagementModule {}
