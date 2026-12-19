const express = require('express');
const validate = require('../middlewares/validate');
const {
    groupCodeParamSchema,
    groupItemIdParamSchema,
    groupMemberIdParamSchema,
    createGroupOrderSchema,
    joinGroupOrderSchema,
    addGroupItemSchema,
    replaceMyGroupItemsSchema,
    updateGroupItemSchema,
    updateMemberReadySchema,
    checkoutGroupOrderSchema,
} = require('../validators/group-order-validator');
const groupOrderController = require('../controllers/group-order-controller');

const router = express.Router();

router.post('/', validate(createGroupOrderSchema, 'body'), groupOrderController.createGroupOrder);
router.get(
    '/:group_code',
    validate(groupCodeParamSchema, 'params'),
    groupOrderController.getGroupOrderDetail,
);
router.post(
    '/:group_code/join',
    validate(groupCodeParamSchema, 'params'),
    validate(joinGroupOrderSchema, 'body'),
    groupOrderController.joinGroupOrder,
);
router.post(
    '/:group_code/items',
    validate(groupCodeParamSchema, 'params'),
    validate(addGroupItemSchema, 'body'),
    groupOrderController.addGroupItem,
);
router.put(
    '/:group_code/my-items',
    validate(groupCodeParamSchema, 'params'),
    validate(replaceMyGroupItemsSchema, 'body'),
    groupOrderController.replaceMyGroupItems,
);
router.patch(
    '/:group_code/items/:item_id',
    validate(groupItemIdParamSchema, 'params'),
    validate(updateGroupItemSchema, 'body'),
    groupOrderController.updateGroupItem,
);
router.delete(
    '/:group_code/items/:item_id',
    validate(groupItemIdParamSchema, 'params'),
    groupOrderController.deleteGroupItem,
);
router.patch(
    '/:group_code/ready',
    validate(groupCodeParamSchema, 'params'),
    validate(updateMemberReadySchema, 'body'),
    groupOrderController.updateMemberReady,
);
router.delete(
    '/:group_code/members/:member_id',
    validate(groupMemberIdParamSchema, 'params'),
    groupOrderController.removeGroupMember,
);
router.post(
    '/:group_code/cancel',
    validate(groupCodeParamSchema, 'params'),
    groupOrderController.cancelGroupOrder,
);
router.post(
    '/:group_code/checkout',
    validate(groupCodeParamSchema, 'params'),
    validate(checkoutGroupOrderSchema, 'body'),
    groupOrderController.checkoutGroupOrder,
);

module.exports = router;
