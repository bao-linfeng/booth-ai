import type { RouteRecordRaw } from 'vue-router';

const routes: RouteRecordRaw[] = [
  {
    meta: {
      icon: 'lucide:users',
      order: 30,
      title: '用户运营',
    },
    name: 'UserManagement',
    path: '/users',
    children: [
      {
        name: 'UserList',
        path: 'list',
        component: () => import('#/views/users/list/index.vue'),
        meta: {
          icon: 'lucide:user',
          title: '用户列表',
        },
      },
      {
        name: 'AdminList',
        path: 'admins',
        component: () => import('#/views/users/admins/index.vue'),
        meta: {
          icon: 'lucide:shield-user',
          title: '管理员列表',
        },
      },
      {
        name: 'UserRoles',
        path: 'roles',
        component: () => import('#/views/users/roles/index.vue'),
        meta: { icon: 'lucide:shield-check', title: '用户角色' },
      },
      {
        name: 'CreditList',
        path: 'credits',
        component: () => import('#/views/users/credits/index.vue'),
        meta: {
          icon: 'lucide:coins',
          title: '积分流水',
        },
      },
    ],
  },
];

export default routes;
