window.Workbench.storeModules.permissions = function () {
  'use strict';

  function normalizePublishPermission(value) {
    return value === 'auto_execute' ? 'auto_execute' : 'auto_create';
  }

  function normalizeManagerApproval(value) {
    return value === 'auto_approve' ? 'auto_approve' : 'human_approve';
  }

  return {
    normalizePublishPermission, normalizeManagerApproval
  };
};
