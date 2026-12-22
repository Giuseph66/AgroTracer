import { Module } from '@nestjs/common';

import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { RolesService } from './roles.service';

@Module({
  controllers: [AdminController],
  providers: [AdminService, RolesService],
})
export class AdminModule {}
