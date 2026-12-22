import { Module } from '@nestjs/common';
import { HrRatesService } from './hr-rates.service';
import {
  HrEmployeeRepository,
  HrLaborRateRepository,
  HrLevelRepository,
  HrInternalActivityRepository,
  HrMemberRepository,
  HrReportingRepository,
  HrTimesheetLineRepository,
  HrTimesheetRepository,
  HrWorkRefsRepository,
  HrSkillRepository,
  HrUserSkillRepository,
  HrWorkTypeRepository,
  HrBookingRepository,
  HrCalendarRepository,
  HrLeaveEntitlementRepository,
  HrLeaveRepository,
  HrLeaveTypeRepository,
  HrMandayAlertRepository,
} from './hr.repositories';
import { EmployeesService } from './employees.service';
import { TimesheetsService } from './timesheets.service';
import { LeavesService } from './leaves.service';
import { AvailabilityService } from './availability.service';
import { MandayVarianceService } from './manday-variance.service';
import { LaborCostService } from './labor-cost.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { RunNumberClientModule } from '../run-number/run-number-client.module';

/**
 * CD-207 — the cost-rate part of HR (CD-17). Exported so Pre-Sales prices
 * labour from it; the employee register and timesheets come with CD-17.
 */
@Module({
  // CD-231 — submitted and returned weeks notify the people concerned.
  imports: [RunNumberClientModule, NotificationsModule],
  providers: [
    HrRatesService,
    HrLevelRepository,
    HrWorkTypeRepository,
    HrLaborRateRepository,
    // CD-229
    EmployeesService,
    HrEmployeeRepository,
    HrSkillRepository,
    HrUserSkillRepository,
    HrMemberRepository,
    // CD-230
    HrReportingRepository,
    // CD-231
    TimesheetsService,
    HrTimesheetRepository,
    HrTimesheetLineRepository,
    HrInternalActivityRepository,
    HrWorkRefsRepository,
    // CD-232
    LeavesService,
    AvailabilityService,
    HrLeaveTypeRepository,
    HrLeaveEntitlementRepository,
    HrLeaveRepository,
    HrBookingRepository,
    HrCalendarRepository,
    // CD-233
    MandayVarianceService,
    HrMandayAlertRepository,
    // CD-234
    LaborCostService,
  ],
  exports: [
    HrRatesService,
    EmployeesService,
    TimesheetsService,
    LeavesService,
    AvailabilityService,
    MandayVarianceService,
    LaborCostService,
  ],
})
export class HrModule {}
