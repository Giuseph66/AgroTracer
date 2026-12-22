import { Module } from '@nestjs/common';

import { PublicLotController } from './public-lot.controller';
import { SlaughterController } from './slaughter.controller';

@Module({ controllers: [SlaughterController, PublicLotController] })
export class SlaughterModule {}
