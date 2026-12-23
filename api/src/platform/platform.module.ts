import { Module } from '@nestjs/common';

import { PlansController } from './plans.controller';
import { PlatformController } from './platform.controller';

@Module({ controllers: [PlatformController, PlansController] })
export class PlatformModule {}
