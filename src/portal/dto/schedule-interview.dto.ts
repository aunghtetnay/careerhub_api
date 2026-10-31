import { IsISO8601 } from 'class-validator';

export class ScheduleInterviewDto {
  @IsISO8601()
  scheduledAt!: string;
}
