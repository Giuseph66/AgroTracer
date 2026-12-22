import { Module } from '@nestjs/common';

import { AccessController } from './access.controller';
import { OrganizationController } from './organization.controller';

@Module({ controllers: [OrganizationController, AccessController] })
export class OrganizationModule {}
