import { Module } from '@nestjs/common';

import { AccessController } from './access.controller';
import { LogoController } from './logo';
import { OrganizationController } from './organization.controller';

@Module({ controllers: [OrganizationController, AccessController, LogoController] })
export class OrganizationModule {}
