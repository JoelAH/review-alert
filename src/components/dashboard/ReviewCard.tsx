'use client';

import React from 'react';
import {
  Card,
  CardContent,
  Typography,
  Box,
  Rating,
  Tooltip,
  useTheme,
  useMediaQuery,
  IconButton,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogContentText,
  DialogActions,
  Button,
} from '@mui/material';
import {
  Android as AndroidIcon,
  Apple as AppleIcon,
  Extension as ExtensionIcon,
  BugReport as BugIcon,
  Lightbulb as LightbulbIcon,
  HelpOutline as QuestionIcon,
  Circle as CircleIcon,
  Delete as DeleteIcon,
  DesignServices as UIIcon,
  Speed as PerformanceIcon,
  AttachMoney as PricingIcon,
  School as OnboardingIcon,
} from '@mui/icons-material';
import { ReviewSentiment, ReviewQuest, ReviewPriority } from '@/lib/models/client/review';
import { ReviewCardProps } from './types';
import CreateQuestButton from './CreateQuestButton';

const ReviewCard: React.FC<ReviewCardProps> = React.memo(({ review, appName, platform, onQuestCreated, onDelete, highlighted = false }) => {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('sm'));
  const [deleteDialogOpen, setDeleteDialogOpen] = React.useState(false);

  const handleDeleteClick = (event: React.MouseEvent) => {
    event.stopPropagation();
    setDeleteDialogOpen(true);
  };

  const handleDeleteConfirm = () => {
    if (onDelete) {
      onDelete(review._id);
    }
    setDeleteDialogOpen(false);
  };

  const handleDeleteCancel = () => {
    setDeleteDialogOpen(false);
  };

  // Decode HTML entities in text
  const decodeHtmlEntities = (text: string): string => {
    const textarea = document.createElement('textarea');
    textarea.innerHTML = text;
    return textarea.value;
  };

  // Platform icon and tooltip mapping
  const getPlatformIcon = () => {
    switch (platform) {
      case 'GooglePlay':
        return (
          <Tooltip title="Google Play" arrow>
            <AndroidIcon sx={{ color: '#4CAF50', fontSize: isMobile ? 20 : 24 }} />
          </Tooltip>
        );
      case 'AppleStore':
        return (
          <Tooltip title="App Store" arrow>
            <AppleIcon sx={{ color: '#000000', fontSize: isMobile ? 20 : 24 }} />
          </Tooltip>
        );
      case 'ChromeExt':
        return (
          <Tooltip title="Chrome Web Store" arrow>
            <ExtensionIcon sx={{ color: '#4285F4', fontSize: isMobile ? 20 : 24 }} />
          </Tooltip>
        );
      default:
        return null;
    }
  };

  // Quest type icon and tooltip mapping
  const getQuestIcon = () => {
    if (!review.quest) return null;

    switch (review.quest) {
      case ReviewQuest.BUG:
        return (
          <Tooltip title="Bug Report" arrow>
            <BugIcon sx={{ color: theme.palette.error.main, fontSize: isMobile ? 16 : 18 }} />
          </Tooltip>
        );
      case ReviewQuest.FEATURE_REQUEST:
        return (
          <Tooltip title="Feature Request" arrow>
            <LightbulbIcon sx={{ color: theme.palette.warning.main, fontSize: isMobile ? 16 : 18 }} />
          </Tooltip>
        );
      case ReviewQuest.UI:
        return (
          <Tooltip title="UI Feedback" arrow>
            <UIIcon sx={{ color: '#9C27B0', fontSize: isMobile ? 16 : 18 }} />
          </Tooltip>
        );
      case ReviewQuest.PERFORMANCE:
        return (
          <Tooltip title="Performance" arrow>
            <PerformanceIcon sx={{ color: '#2196F3', fontSize: isMobile ? 16 : 18 }} />
          </Tooltip>
        );
      case ReviewQuest.PRICING:
        return (
          <Tooltip title="Pricing" arrow>
            <PricingIcon sx={{ color: '#4CAF50', fontSize: isMobile ? 16 : 18 }} />
          </Tooltip>
        );
      case ReviewQuest.ONBOARDING:
        return (
          <Tooltip title="Onboarding" arrow>
            <OnboardingIcon sx={{ color: '#00BCD4', fontSize: isMobile ? 16 : 18 }} />
          </Tooltip>
        );
      case ReviewQuest.OTHER:
      default:
        return (
          <Tooltip title="Other Feedback" arrow>
            <QuestionIcon sx={{ color: theme.palette.info.main, fontSize: isMobile ? 16 : 18 }} />
          </Tooltip>
        );
    }
  };

  // Priority indicator with color and tooltip
  const getPriorityIndicator = () => {
    if (!review.priority) return null;

    const getPriorityColor = () => {
      switch (review.priority) {
        case ReviewPriority.HIGH:
          return theme.palette.error.main;
        case ReviewPriority.MEDIUM:
          return theme.palette.warning.main;
        case ReviewPriority.LOW:
          return theme.palette.grey[500];
        default:
          return theme.palette.grey[500];
      }
    };

    const getPriorityTooltip = () => {
      switch (review.priority) {
        case ReviewPriority.HIGH:
          return 'High Priority';
        case ReviewPriority.MEDIUM:
          return 'Medium Priority';
        case ReviewPriority.LOW:
          return 'Low Priority';
        default:
          return 'Priority';
      }
    };

    return (
      <Tooltip title={getPriorityTooltip()} arrow>
        <CircleIcon 
          sx={{ 
            color: getPriorityColor(), 
            fontSize: isMobile ? 12 : 14,
            ml: 0.5
          }} 
        />
      </Tooltip>
    );
  };

  // Sentiment border color
  const getSentimentBorderColor = () => {
    switch (review.sentiment) {
      case ReviewSentiment.POSITIVE:
        return theme.palette.success.main;
      case ReviewSentiment.NEGATIVE:
        return theme.palette.error.main;
      case ReviewSentiment.NEUTRAL:
        return theme.palette.grey[500];
      default:
        return theme.palette.grey[300];
    }
  };

  // Sentiment tooltip
  const getSentimentTooltip = () => {
    switch (review.sentiment) {
      case ReviewSentiment.POSITIVE:
        return 'Positive feedback';
      case ReviewSentiment.NEGATIVE:
        return 'Negative feedback';
      case ReviewSentiment.NEUTRAL:
        return 'Neutral feedback';
      default:
        return 'Unclassified feedback';
    }
  };

  // Format date
  const formatDate = (date: Date | string) => {
    const dateObj = typeof date === 'string' ? new Date(date) : date;
    return dateObj.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  };

  return (
    <Tooltip title={getSentimentTooltip()} arrow placement="left">
      <Card
        sx={{
          mb: 2,
          borderLeft: `4px solid ${getSentimentBorderColor()}`,
          transition: 'all 0.2s ease-in-out',
          cursor: 'pointer',
          backgroundColor: highlighted ? theme.palette.action.selected : 'background.paper',
          boxShadow: highlighted ? theme.shadows[4] : theme.shadows[1],
          '&:hover': {
            transform: 'translateY(-2px)',
            boxShadow: theme.shadows[4],
            borderLeftWidth: '6px',
          },
          '@media (max-width: 600px)': {
            mb: 1.5,
            '&:hover': {
              transform: 'none', // Disable hover transform on mobile
              boxShadow: theme.shadows[2],
            },
          },
        }}
      >
        <CardContent sx={{ p: isMobile ? 2 : 3 }}>
          {/* Header with platform, app name, and indicators */}
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              mb: 1.5,
              flexWrap: 'wrap',
              gap: 1,
            }}
          >
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0, flex: 1 }}>
              {getPlatformIcon()}
              <Typography
                variant="subtitle2"
                sx={{
                  fontWeight: 600,
                  color: theme.palette.text.primary,
                  fontSize: isMobile ? '0.875rem' : '1rem',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {decodeHtmlEntities(appName)}
              </Typography>
            </Box>
            
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexShrink: 0 }}>
              {getQuestIcon()}
              {getPriorityIndicator()}
            </Box>
          </Box>

          {/* Reviewer name and date */}
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              mb: 1,
              flexWrap: 'wrap',
              gap: 1,
            }}
          >
            <Typography
              variant="body2"
              sx={{
                fontWeight: 500,
                color: theme.palette.text.secondary,
                fontSize: isMobile ? '0.75rem' : '0.875rem',
              }}
            >
              {decodeHtmlEntities(review.name)}
            </Typography>
            <Typography
              variant="caption"
              sx={{
                color: theme.palette.text.secondary,
                fontSize: isMobile ? '0.7rem' : '0.75rem',
              }}
            >
              {formatDate(review.date)}
            </Typography>
          </Box>

          {/* Rating */}
          <Box sx={{ mb: 1.5 }}>
            <Rating
              value={review.rating}
              readOnly
              size={isMobile ? 'small' : 'medium'}
              sx={{
                '& .MuiRating-iconFilled': {
                  color: theme.palette.warning.main,
                },
              }}
            />
          </Box>

          {/* Review comment and create quest button */}
          <Box sx={{ position: 'relative' }}>
            <Typography
              variant="body2"
              sx={{
                color: theme.palette.text.primary,
                lineHeight: 1.5,
                fontSize: isMobile ? '0.875rem' : '1rem',
                wordBreak: 'break-word',
                pr: isMobile ? 0 : 12, // Add padding right to avoid overlap with button on desktop
                pb: isMobile ? 6 : 0, // Add padding bottom on mobile
              }}
            >
              {decodeHtmlEntities(review.comment)}
            </Typography>
            
            {/* Action buttons positioned at bottom right */}
            <Box
              sx={{
                position: 'absolute',
                bottom: isMobile ? 0 : -8,
                right: 0,
                zIndex: 1,
                display: 'flex',
                gap: 1,
                alignItems: 'center',
              }}
            >
              <CreateQuestButton 
                review={review} 
                onQuestCreated={onQuestCreated}
              />
              <Tooltip title="Delete review" arrow>
                <IconButton
                  size="small"
                  onClick={handleDeleteClick}
                  sx={{
                    color: theme.palette.error.main,
                    opacity: 0.7,
                    '&:hover': {
                      opacity: 1,
                      backgroundColor: theme.palette.error.light + '20',
                    },
                  }}
                >
                  <DeleteIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            </Box>
          </Box>
        </CardContent>

        {/* Delete Confirmation Dialog */}
        <Dialog
          open={deleteDialogOpen}
          onClose={handleDeleteCancel}
          aria-labelledby="delete-dialog-title"
          aria-describedby="delete-dialog-description"
        >
          <DialogTitle id="delete-dialog-title">
            Delete Review
          </DialogTitle>
          <DialogContent>
            <DialogContentText id="delete-dialog-description">
              Are you sure you want to delete this review from {decodeHtmlEntities(review.name)}? This action cannot be undone.
            </DialogContentText>
          </DialogContent>
          <DialogActions>
            <Button onClick={handleDeleteCancel} color="primary">
              Cancel
            </Button>
            <Button onClick={handleDeleteConfirm} color="error" variant="contained">
              Delete
            </Button>
          </DialogActions>
        </Dialog>
      </Card>
    </Tooltip>
  );
});

ReviewCard.displayName = 'ReviewCard';

export default ReviewCard;