export function classInvitation(classId: number, name: string) {
  return {
    title: '邀请你加入' + name,
    path: '/pages/login/login?invite=' + classId,
    imageUrl: '/assets/home-campus.jpg',
  }
}
