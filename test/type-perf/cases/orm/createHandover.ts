import { orm } from '../client';

export async function createHandover(
  keys: {
    readonly orgId: string;
    readonly fromUserId: string;
    readonly toUserId: string;
    readonly approverId: string;
    readonly commentId: string;
  },
  projectId: string,
  taskId: string,
  attachmentId: string,
) {
  return orm.Handover.create({
    ...keys,
    note: 'On leave until Monday',
    project: (project) => project.connect({ id: projectId }),
    task: (task) => task.connect({ id: taskId }),
    attachment: (attachment) => attachment.connect({ id: attachmentId }),
  });
}
