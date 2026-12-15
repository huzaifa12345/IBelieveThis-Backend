import { DataTypes } from 'sequelize';
import sequelize from '../config/db.js';

const AnalyticsEvent = sequelize.define(
  'AnalyticsEvent',
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },
    event_type: {
      type: DataTypes.STRING(40),
      allowNull: false,
      defaultValue: 'page_view',
    },
    path: {
      type: DataTypes.STRING(500),
      allowNull: false,
      defaultValue: '/',
    },
    title: {
      type: DataTypes.STRING(300),
      allowNull: true,
    },
    referrer: {
      type: DataTypes.STRING(500),
      allowNull: true,
    },
    session_id: {
      type: DataTypes.STRING(64),
      allowNull: false,
      index: true,
    },
    country: {
      type: DataTypes.STRING(8),
      allowNull: true,
      index: true,
    },
    region: {
      type: DataTypes.STRING(80),
      allowNull: true,
    },
    city: {
      type: DataTypes.STRING(120),
      allowNull: true,
    },
    ip_hash: {
      type: DataTypes.STRING(64),
      allowNull: true,
    },
    product_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
      index: true,
    },
  },
  {
    tableName: 'analytics_events',
    timestamps: true,
    updatedAt: false,
    indexes: [
      { fields: ['createdAt'] },
      { fields: ['session_id', 'createdAt'] },
      { fields: ['event_type', 'createdAt'] },
    ],
  }
);

export default AnalyticsEvent;
